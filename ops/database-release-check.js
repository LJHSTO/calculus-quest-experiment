const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const initSqlJs = require("sql.js");

const TRANSIENT_TABLES = new Set([
  "sessions",
  "registration_links",
  "registration_invites",
  "authentication_failures"
]);

const PERMANENT_TABLES = [
  "users",
  "quiz_results",
  "events",
  "snapshots",
  "feedback",
  "agent_decisions",
  "interaction_evidence_snapshots",
  "learning_notes",
  "learning_assistant_messages",
  "learning_assistant_conversations",
  "learning_assistant_daily_usage",
  "learning_state_versions",
  "grading_regrade_audits",
  "experiment_assignments",
  "proactive_participation",
  "proactive_protocol_snapshots",
  "proactive_experiment_runtime",
  "proactive_experiment_runtime_events",
  "proactive_decisions",
  "proactive_interventions",
  "proactive_policy_state",
  "proactive_outcome_sessions",
  "proactive_outcome_attempts",
  "learner_preferences",
  "learner_preference_history",
  "learner_entry",
  "learner_support_cycles",
  "learner_support_rounds",
  "three_arm_protocols",
  "three_arm_wjx_codes",
  "three_arm_runs",
  "three_arm_consents",
  "three_arm_records",
  "three_arm_math_ratings",
  "three_arm_math_final_scores",
  "three_arm_scenario_ratings",
  "three_arm_scenario_final_scores",
  "three_arm_rater_access",
  "three_arm_rater_grants",
  "three_arm_rater_policy",
  "three_arm_authenticated_ratings",
  "regulation_transfer_sessions",
  "regulation_transfer_ratings",
  "regulation_transfer_final_scores",
  "team_participant_invitations",
  "pilot_versions",
  "pilot_allocations",
  "pilot_enrollments",
  "pilot_opportunities",
  "pilot_answers",
  "pilot_events",
  "pilot_raters",
  "pilot_annotations",
  "study_workbench_protocols",
  "study_workbench_sessions",
  "study_workbench_events",
  "study_workbench_process",
  "system_announcements",
  "system_announcement_reads",
  "teacher_review_edits",
  "teacher_review_history",
  "teacher_review_signatures",
  "agent_tasks",
  "agent_permissions",
  "agent_memory",
  "agent_action_receipts"
];

function quoteIdent(name) {
  return `"${String(name).replaceAll('"', '""')}"`;
}

function parseArgs(argv) {
  const args = {
    db: "",
    writeReport: "",
    compare: "",
    expectUnchanged: false,
    assertExternal: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--db") args.db = path.resolve(argv[++index] || "");
    else if (arg === "--write-report") args.writeReport = path.resolve(argv[++index] || "");
    else if (arg === "--compare") args.compare = path.resolve(argv[++index] || "");
    else if (arg === "--expect-unchanged") args.expectUnchanged = true;
    else if (arg === "--assert-external") args.assertExternal = true;
    else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node ops/database-release-check.js --db <path> [--assert-external] [--write-report <json>] [--compare <json>] [--expect-unchanged]");
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!args.db) throw new Error("--db is required.");
  return args;
}

function queryOne(database, sql) {
  const statement = database.prepare(sql);
  try {
    return statement.step() ? statement.getAsObject() : {};
  } finally {
    statement.free();
  }
}

function queryAll(database, sql) {
  const statement = database.prepare(sql);
  const rows = [];
  try {
    while (statement.step()) rows.push(statement.getAsObject());
    return rows;
  } finally {
    statement.free();
  }
}

function workspaceContains(filePath) {
  const root = path.resolve(__dirname, "..");
  const relative = path.relative(root, filePath);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function serializePkValue(row, pkCols) {
  if (pkCols.length === 1) {
    const val = row[pkCols[0]];
    return val === null || val === undefined ? "null" : String(val);
  }
  return JSON.stringify(pkCols.map((col) => row[col]));
}

function digestPrimaryKey(salt, tableName, serializedPk) {
  return crypto
    .createHmac("sha256", salt)
    .update(`${tableName}\0${serializedPk}`)
    .digest("hex")
    .slice(0, 32);
}

function inspectPermanentTable(database, tableName, pkHashSalt) {
  const qName = quoteIdent(tableName);
  const info = queryAll(database, `PRAGMA table_info(${qName})`);
  const colNames = new Set(info.map((c) => c.name));
  const latestCol = colNames.has("created_at") ? "created_at" : colNames.has("at") ? "at" : "";
  const countRow = queryOne(
    database,
    `SELECT COUNT(*) AS rows${latestCol ? `, MAX(${quoteIdent(latestCol)}) AS latest` : ""} FROM ${qName}`
  );
  const rows = Number(countRow.rows || 0);
  const latest = countRow.latest || "";

  let pkCols = info
    .filter((c) => Number(c.pk) > 0)
    .sort((a, b) => Number(a.pk) - Number(b.pk))
    .map((c) => c.name);
  let selectSql;
  if (pkCols.length > 0) {
    selectSql = `SELECT ${pkCols.map(quoteIdent).join(", ")} FROM ${qName}`;
  } else {
    pkCols = ["rowid"];
    selectSql = `SELECT rowid AS rowid FROM ${qName}`;
  }

  const pkDigests = queryAll(database, selectSql)
    .map((row) => digestPrimaryKey(pkHashSalt, tableName, serializePkValue(row, pkCols)))
    .sort();
  const pkSha256 = crypto
    .createHash("sha256")
    .update(JSON.stringify(pkDigests))
    .digest("hex");

  return {
    rows,
    latest,
    transient: false,
    pkColumns: pkCols,
    pkSha256,
    pkDigests
  };
}

function inspectTransientTable(database, tableName) {
  const qName = quoteIdent(tableName);
  const info = queryAll(database, `PRAGMA table_info(${qName})`);
  const colNames = new Set(info.map((c) => c.name));
  const latestCol = colNames.has("created_at") ? "created_at" : colNames.has("at") ? "at" : "";
  const countRow = queryOne(
    database,
    `SELECT COUNT(*) AS rows${latestCol ? `, MAX(${quoteIdent(latestCol)}) AS latest` : ""} FROM ${qName}`
  );
  return {
    rows: Number(countRow.rows || 0),
    latest: countRow.latest || "",
    transient: true
  };
}

function assertModernBaselineReport(baseline) {
  if (
    !baseline
    || !Number.isInteger(Number(baseline.schemaVersion))
    || Number(baseline.schemaVersion) < 3
    || baseline.pkHashScheme !== "hmac-sha256-128"
    || typeof baseline.pkHashSalt !== "string"
    || baseline.pkHashSalt.length < 32
    || baseline.tables?.agent_tasks?.transient === true
  ) {
    throw new Error(
      "Legacy database release report format detected; regenerate the baseline report with --write-report before running --compare."
    );
  }
}

function compareReports(current, baseline, expectUnchanged) {
  assertModernBaselineReport(baseline);
  const failures = [];
  if (current.integrity !== "ok") {
    failures.push(`integrity_check failed: ${current.integrity || "unknown"}`);
  }
  const allNames = new Set([
    ...PERMANENT_TABLES,
    ...TRANSIENT_TABLES,
    ...Object.keys(baseline.tables || {}),
    ...Object.keys(current.tables || {})
  ]);

  for (const table of allNames) {
    const beforeItem = baseline.tables?.[table];
    const afterItem = current.tables?.[table];
    const isTransient = TRANSIENT_TABLES.has(table) || beforeItem?.transient === true || afterItem?.transient === true;
    const beforeRows = Number(beforeItem?.rows || 0);
    const afterRows = Number(afterItem?.rows || 0);

    if (isTransient) {
      if (expectUnchanged && afterRows !== beforeRows) {
        failures.push(`${table} (transient): ${afterRows} != ${beforeRows}`);
      }
      continue;
    }

    if (beforeRows > 0 && (!afterItem || afterItem.missing)) {
      failures.push(`${table}: permanent table missing after upgrade (${beforeRows} rows lost)`);
      continue;
    }
    if (afterRows < beforeRows) {
      failures.push(`${table}: ${afterRows} < ${beforeRows}`);
    }
    if (Array.isArray(beforeItem?.pkDigests) && beforeItem.pkDigests.length > 0) {
      const afterDigests = new Set(afterItem?.pkDigests || []);
      const missingDigests = beforeItem.pkDigests.filter((d) => !afterDigests.has(d));
      if (missingDigests.length > 0) {
        failures.push(
          `${table}: missing ${missingDigests.length} existing primary key digest(s) (first: ${missingDigests[0].slice(0, 12)})`
        );
      }
    }
  }

  if (expectUnchanged && current.sha256 !== baseline.sha256) {
    failures.push(`SHA-256 changed: ${current.sha256} != ${baseline.sha256}`);
  }
  if (failures.length) {
    throw new Error(`Database release check failed:\n${failures.join("\n")}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.db) || !fs.statSync(args.db).isFile()) {
    throw new Error(`Database file not found: ${args.db}`);
  }
  if (args.assertExternal && workspaceContains(args.db)) {
    throw new Error("Database must be outside the code repository.");
  }

  const baseline = args.compare ? JSON.parse(fs.readFileSync(args.compare, "utf8")) : null;
  if (baseline) assertModernBaselineReport(baseline);
  const pkHashSalt = baseline?.pkHashSalt || crypto.randomBytes(32).toString("hex");

  const bytes = fs.readFileSync(args.db);
  const SQL = await initSqlJs();
  let database;
  try {
    database = new SQL.Database(bytes);
    const integrityRows = queryAll(database, "PRAGMA integrity_check");
    if (integrityRows.length !== 1 || integrityRows[0].integrity_check !== "ok") {
      throw new Error(`Database integrity check failed: ${JSON.stringify(integrityRows)}`);
    }

    const existingTables = new Set(
      queryAll(database, "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .map((r) => r.name)
    );
    const trackedTables = [...new Set([...PERMANENT_TABLES, ...TRANSIENT_TABLES, ...existingTables])];
    const tables = {};
    for (const table of trackedTables) {
      const isTransient = TRANSIENT_TABLES.has(table);
      if (!existingTables.has(table)) {
        tables[table] = { rows: 0, missing: true, latest: "", transient: isTransient };
        continue;
      }
      tables[table] = isTransient
        ? inspectTransientTable(database, table)
        : inspectPermanentTable(database, table, pkHashSalt);
    }

    const report = {
      schemaVersion: 3,
      integrity: "ok",
      pkHashScheme: "hmac-sha256-128",
      pkHashSalt,
      generatedAt: new Date().toISOString(),
      database: args.db,
      bytes: bytes.length,
      sha256: crypto.createHash("sha256").update(bytes).digest("hex").toUpperCase(),
      tables
    };

    if (baseline) {
      compareReports(report, baseline, args.expectUnchanged);
    }
    if (args.writeReport) {
      const reportDir = path.dirname(args.writeReport);
      fs.mkdirSync(reportDir, { recursive: true, mode: 0o700 });
      try { fs.chmodSync(reportDir, 0o700); } catch {}
      fs.writeFileSync(args.writeReport, `${JSON.stringify(report, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
      fs.chmodSync(args.writeReport, 0o600);
    }

    console.log(`Database: ${report.database}`);
    console.log(`Integrity: ${report.integrity}`);
    console.log(`SHA-256: ${report.sha256}`);
    for (const table of trackedTables) {
      const item = report.tables[table];
      if (item.missing && !PERMANENT_TABLES.includes(table) && !TRANSIENT_TABLES.has(table)) continue;
      if (item.missing && item.rows === 0 && table !== "users" && table !== "sessions") continue;
      console.log(`${table}${item.transient ? " [transient]" : ""}: ${item.rows}${item.latest ? ` (latest ${item.latest})` : ""}`);
    }
    if (baseline) console.log("Comparison passed: no permanent research table lost rows or primary keys.");
  } finally {
    if (database) database.close();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  PERMANENT_TABLES,
  TRANSIENT_TABLES,
  digestPrimaryKey,
  compareReports
};
