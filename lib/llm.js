// LLM adapter. Defaults to a mock provider so local development never blocks on the network.
// Set LLM_PROVIDER=openai-compatible and provide an environment credential or LLM_CONFIG_FILE.

const fs = require("fs");
const path = require("path");

const OPENAI_COMPATIBLE_DEFAULT_BASE_URL = "https://api.innospark.cn/v1";
const OPENAI_COMPATIBLE_DEFAULT_MODEL = "gemini-2.5-flash";
const OPENAI_OFFICIAL_BASE_URL = "https://api.openai.com/v1";
const LLM_CONFIG_FILE_ENV_KEYS = [
  "LLM_CONFIG_FILE",
  "OPENAI_COMPATIBLE_CONFIG_FILE",
  "LLM_API_KEY_FILE",
  "OPENAI_COMPATIBLE_API_KEY_FILE"
];

function loadEnvFile() {
  try {
    const envPath = path.join(process.cwd(), ".env");
    if (!fs.existsSync(envPath)) return;
    const text = fs.readFileSync(envPath, "utf8");
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      const first = val.charCodeAt(0);
      const last = val.charCodeAt(val.length - 1);
      if (val.length >= 2 && first === last && (first === 34 || first === 39)) val = val.slice(1, -1);
      if (key && process.env[key] === undefined) process.env[key] = val;
    }
  } catch (error) {
    console.warn(".env load skipped:", error.message);
  }
}

loadEnvFile();

// npm start reads .env after Node has started, so NODE_USE_ENV_PROXY alone
// cannot reliably configure fetch. Install the explicitly configured proxy
// for both fetch and HTTP(S), without silently switching to direct access.
let proxyConfigError = null;
if (process.env.NODE_USE_ENV_PROXY === '1' && (process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy)) {
  try {
    const configureProxy = require('node:http').setGlobalProxyFromEnv;
    if (typeof configureProxy !== 'function') throw new Error('Proxy configuration requires a supported Node runtime');
    configureProxy(process.env);
  } catch {
    proxyConfigError = 'LLM_PROXY_CONFIG_INVALID';
    console.warn('LLM proxy initialization failed; check Node version and proxy configuration.');
  }
}

function provider() {
  return (process.env.LLM_PROVIDER || "mock").toLowerCase();
}

function firstText(...values) {
  for (const value of values) {
    const text = String(value || "").trim();
    if (text) return text;
  }
  return "";
}

function firstListItem(value = "") {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .find(Boolean) || "";
}

function stripOuterQuotes(value = "") {
  const text = String(value || "").trim();
  if (text.length < 2) return text;
  const first = text[0];
  const last = text[text.length - 1];
  if ((first === "\"" && last === "\"") || (first === "'" && last === "'")) {
    return text.slice(1, -1).trim();
  }
  return text;
}

function assignmentValues(text = "") {
  const values = {};
  for (const line of String(text || "").split(/\r?\n/)) {
    const match = line.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    values[match[1].toUpperCase()] = stripOuterQuotes(match[2]);
  }
  return values;
}

function objectValue(source, keys) {
  if (!source || typeof source !== "object") return "";
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined && value !== null && String(value).trim()) {
      return String(value).trim();
    }
  }
  return "";
}

function endpointConfig(endpoint = "") {
  const value = String(endpoint || "").trim();
  if (!value) return { baseUrl: "", wireApi: "" };
  try {
    const url = new URL(value);
    const pathname = url.pathname.replace(/\/+$/g, "");
    let basePath = pathname;
    let wireApi = "";
    if (/\/chat\/completions$/i.test(pathname)) {
      basePath = pathname.replace(/\/chat\/completions$/i, "");
      wireApi = "chat-completions";
    } else if (/\/responses$/i.test(pathname)) {
      basePath = pathname.replace(/\/responses$/i, "");
      wireApi = "responses";
    }
    url.pathname = basePath || "/";
    url.search = "";
    url.hash = "";
    return {
      baseUrl: url.toString().replace(/\/$/g, ""),
      wireApi
    };
  } catch {
    return { baseUrl: value, wireApi: "" };
  }
}

function parseLlmConfigText(text = "") {
  const source = String(text || "").trim();
  if (!source) return {};

  const assignments = assignmentValues(source);
  let json = {};
  if (source.startsWith("{")) {
    try {
      json = JSON.parse(source);
    } catch {
      json = {};
    }
  }

  const normalized = source.replace(/\\"/g, "\"");
  const bearerMatch = normalized.match(/Authorization\s*:\s*Bearer\s+([^\s"'\\]+)/i);
  const urlMatch = normalized.match(/https?:\/\/[^\s"'\\]+/i);
  const modelMatch = normalized.match(/["']model["']\s*:\s*["']([^"']+)["']/i);
  const labeledKeyMatch = normalized.match(
    /(?:api[_ -]?key|密钥)\s*[:：]\s*["']?([^\s"'\\]+)/i
  );
  const endpoint = firstText(
    objectValue(json, ["baseUrl", "base_url", "endpoint", "url"]),
    assignments.OPENAI_COMPATIBLE_BASE_URL,
    assignments.OPENAI_BASE_URL,
    assignments.INNOSPARK_BASE_URL,
    assignments.OPENROUTER_BASE_URL,
    assignments.BASE_URL,
    urlMatch?.[0]
  );
  const derivedEndpoint = endpointConfig(endpoint);

  let apiKey = firstText(
    objectValue(json, ["apiKey", "api_key", "key", "token"]),
    assignments.OPENAI_COMPATIBLE_API_KEY,
    assignments.OPENAI_API_KEY,
    assignments.INNOSPARK_API_KEY,
    assignments.OPENROUTER_API_KEY,
    assignments.API_KEY,
    assignments.TOKEN,
    bearerMatch?.[1],
    labeledKeyMatch?.[1]
  );
  if (!apiKey) {
    const contentLines = source
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"));
    if (
      contentLines.length === 1
      && !/\s/.test(contentLines[0])
      && !/^https?:\/\//i.test(contentLines[0])
    ) {
      apiKey = stripOuterQuotes(contentLines[0]);
    }
  }

  return {
    apiKey,
    baseUrl: firstText(
      objectValue(json, ["baseUrl", "base_url"]),
      assignments.OPENAI_COMPATIBLE_BASE_URL,
      assignments.OPENAI_BASE_URL,
      assignments.INNOSPARK_BASE_URL,
      assignments.OPENROUTER_BASE_URL,
      assignments.BASE_URL,
      derivedEndpoint.baseUrl
    ),
    model: firstText(
      objectValue(json, ["model"]),
      assignments.OPENAI_COMPATIBLE_MODEL,
      assignments.OPENAI_MODEL,
      assignments.INNOSPARK_MODEL,
      assignments.OPENROUTER_MODEL,
      assignments.DEFAULT_MODEL,
      firstListItem(assignments.OPENROUTER_MODELS),
      assignments.MODEL,
      modelMatch?.[1]
    ),
    wireApi: firstText(
      objectValue(json, ["wireApi", "wire_api"]),
      assignments.OPENAI_COMPATIBLE_WIRE_API,
      assignments.OPENAI_WIRE_API,
      assignments.WIRE_API,
      derivedEndpoint.wireApi
    )
  };
}

function configuredFilePath(overrides = {}) {
  return firstText(
    overrides.configFile,
    overrides.apiKeyFile,
    ...LLM_CONFIG_FILE_ENV_KEYS.map((key) => process.env[key])
  );
}

function readLlmConfigFile(filePath = "") {
  const resolvedPath = path.resolve(String(filePath || "").trim());
  let source;
  try {
    source = fs.readFileSync(resolvedPath, "utf8");
  } catch {
    const error = new Error(`LLM configuration file could not be read: ${resolvedPath}`);
    error.code = "LLM_CONFIG_FILE_UNREADABLE";
    throw error;
  }
  const parsed = parseLlmConfigText(source);
  if (!parsed.apiKey) {
    const error = new Error(`LLM configuration file does not contain a usable API key: ${resolvedPath}`);
    error.code = "LLM_CONFIG_FILE_INVALID";
    throw error;
  }
  return parsed;
}

function responseTextFromValue(value, depth = 0) {
  if (depth > 8 || value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map((item) => responseTextFromValue(item, depth + 1)).join("");
  }
  if (typeof value !== "object") return "";
  if (typeof value.text === "string" && value.text.trim()) return value.text;
  if (typeof value.output_text === "string" && value.output_text.trim()) return value.output_text;
  if (
    typeof value.value === "string"
    && value.value.trim()
    && (!value.type || /text/i.test(value.type))
  ) {
    return value.value;
  }
  for (const key of ["content", "parts", "output", "message", "candidates", "choices", "response", "data"]) {
    const text = responseTextFromValue(value[key], depth + 1);
    if (text) return text;
  }
  return "";
}

function responseTextFromChatCompletion(json) {
  return responseTextFromValue(json).trim();
}

function requireResponseText(json) {
  const text = responseTextFromChatCompletion(json);
  if (!text) {
    const error = new Error("LLM returned an empty text response");
    error.code = "LLM_EMPTY_RESPONSE";
    throw error;
  }
  return text;
}

async function complete({ system, user, jsonHint = false, maxTokens = 600 } = {}) {
  const which = provider();
  if (isLiveProvider(which)) return compatibleComplete({ system, user, jsonHint, maxTokens });
  return mockComplete({ system, user, jsonHint });
}

function isLiveProvider(which) {
  return ["openai-compatible", "innospark", "openai"].includes(which);
}

function liveConfig(modelOverride = "", overrides = {}) {
  if(proxyConfigError)throw Object.assign(new Error('Model proxy is not configured correctly'),{code:proxyConfigError});
  const which=String(overrides.provider||provider()).toLowerCase();
  const official=which==='openai';
  const baseHint=firstText(overrides.baseUrl,process.env.OPENAI_COMPATIBLE_BASE_URL,process.env.INNOSPARK_BASE_URL,official?process.env.OPENAI_BASE_URL: '');
  const useOfficialEnvKey=official||/^https:\/\/api\.openai\.com(?:\/|$)/.test(baseHint);
  const directApiKey = firstText(
    overrides.apiKey,
    official ? process.env.OPENAI_API_KEY : '',
    process.env.OPENAI_COMPATIBLE_API_KEY,
    useOfficialEnvKey ? process.env.OPENAI_API_KEY : '',
    official ? '' : process.env.INNOSPARK_API_KEY
  );
  const configFile = configuredFilePath(overrides);
  const fileConfig = !directApiKey && configFile
    ? readLlmConfigFile(configFile)
    : {};
  const baseUrl =
    overrides.baseUrl
    || process.env.OPENAI_COMPATIBLE_BASE_URL
    || process.env.INNOSPARK_BASE_URL
    || (official ? process.env.OPENAI_BASE_URL : '')
    || fileConfig.baseUrl
    || (official ? OPENAI_OFFICIAL_BASE_URL : OPENAI_COMPATIBLE_DEFAULT_BASE_URL);
  const officialEndpoint = new URL(baseUrl).origin === 'https://api.openai.com';
  if(official&&!officialEndpoint)throw Object.assign(new Error('OpenAI provider requires the official HTTPS endpoint'),{code:'LLM_CONFIG_INVALID'});
  const apiKey = directApiKey || fileConfig.apiKey;
  if(/^sk-(?:proj|svcacct)-/.test(apiKey||'')&&!officialEndpoint)throw Object.assign(new Error('An official OpenAI project key must use the official endpoint'),{code:'LLM_CONFIG_INVALID'});
  const model =
    modelOverride
    || (official ? process.env.OPENAI_MODEL : '')
    || process.env.OPENAI_COMPATIBLE_MODEL
    || process.env.INNOSPARK_MODEL
    || fileConfig.model
    || (official ? 'gpt-6-luna' : OPENAI_COMPATIBLE_DEFAULT_MODEL);
  const wireApi = normalizeWireApi(
    overrides.wireApi
    || process.env.OPENAI_COMPATIBLE_WIRE_API
    || process.env.OPENAI_WIRE_API
    || fileConfig.wireApi
    || (official ? 'responses' : 'chat-completions')
  );
  if (!apiKey) throw new Error("OpenAI-compatible API key is not set");
  return {
    baseUrl,
    apiKey,
    model,
    wireApi,
    credentialSource: directApiKey ? "environment" : "file"
  };
}

function runtimeInfo(overrides = {}) {
  const selectedProvider = String(overrides.provider || provider()).trim().toLowerCase();
  const live = isLiveProvider(selectedProvider);
  if (!live) {
    return {
      provider: selectedProvider,
      live: false,
      liveConfigured: false,
      model: "",
      wireApi: "",
      credentialSource: ""
    };
  }
  try {
    const config = liveConfig(overrides.model, {...overrides,provider:selectedProvider});
    return {
      provider: selectedProvider,
      live: true,
      liveConfigured: true,
      model: config.model,
      wireApi: config.wireApi,
      reasoningEffort: responseReasoningEffort(config.wireApi, config.model),
      enableThinking: configuredThinking(overrides.enableThinking),
      credentialSource: config.credentialSource
    };
  } catch (error) {
    return {
      provider: selectedProvider,
      live: true,
      liveConfigured: false,
      model: firstText(overrides.model),
      wireApi: normalizeWireApi(overrides.wireApi || ""),
      credentialSource: "",
      configErrorCode: error?.code || "LLM_CONFIG_MISSING"
    };
  }
}

function chatCompletionsUrl(baseUrl) {
  return new URL("chat/completions", baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
}

function responsesUrl(baseUrl) {
  return new URL("responses", baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
}

function normalizeWireApi(value = "") {
  const normalized = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/_/g, "-");
  return ["responses", "response"].includes(normalized)
    ? "responses"
    : "chat-completions";
}

function shouldDisableThinkingForJson(model = "") {
  return /qwen/i.test(String(model || ""));
}

function isDeepSeekThinkingModel(model = "") {
  return /deepseek.*(?:v4|flash)/i.test(String(model || ""));
}

function configuredThinking(overrideValue) {
  const override = String(overrideValue ?? "").trim();
  const value = (override || String(process.env.OPENAI_COMPATIBLE_ENABLE_THINKING || "").trim()).toLowerCase();
  if (!value) return null;
  if (value === "true") return true;
  if (value === "false") return false;
  const setting = override ? "enableThinking" : "OPENAI_COMPATIBLE_ENABLE_THINKING";
  throw Object.assign(new Error(`${setting} must be true or false`), {code:"LLM_CONFIG_INVALID"});
}

function responseReasoningEffort(wireApi, model) {
  if (wireApi !== "responses") return null;
  if (/^gpt-6-luna(?:$|-\d{4}-\d{2}-\d{2}$)/.test(model)) return "none";
  if (/^gpt-5-nano(?:$|-\d{4}-\d{2}-\d{2}$)/.test(model)) return "minimal";
  return null;
}

function completionRequest({
  wireApi,
  model,
  system,
  user,
  jsonHint,
  maxTokens,
  temperature,
  enableThinking
}) {
  if (wireApi === "responses") {
    const body = {
      model,
      instructions: system || "",
      input: user || "",
      max_output_tokens: maxTokens,
      store: false
    };
    const effort = responseReasoningEffort(wireApi, model);
    if (effort !== null) {
      body.reasoning = { effort };
      if (jsonHint && effort === "minimal") body.max_output_tokens = Math.max(maxTokens, 900);
    } else if (Number.isFinite(Number(temperature))) body.temperature = Number(temperature);
    if (jsonHint) {
      body.text = { format: { type: "json_object" } };
      // Responses JSON mode also requires JSON in input, not only instructions.
      if (!/\bjson\b/i.test(body.input)) body.input += "\n请仅返回有效的 JSON 对象。";
    }
    return body;
  }
  const body = {
    model,
    messages: [
      { role: "system", content: system || "" },
      { role: "user", content: user || "" }
    ],
    max_tokens: maxTokens
  };
  if (Number.isFinite(Number(temperature))) body.temperature = Number(temperature);
  const resolvedThinking = configuredThinking(enableThinking);
  const deepSeekThinking = isDeepSeekThinkingModel(model);
  if (resolvedThinking !== null) {
    if (deepSeekThinking) body.thinking = { type: resolvedThinking ? "enabled" : "disabled" };
    else body.enable_thinking = resolvedThinking;
  }
  if (jsonHint) {
    body.response_format = { type: "json_object" };
    if (resolvedThinking === null && shouldDisableThinkingForJson(model)) body.enable_thinking = false;
    if (resolvedThinking === null && deepSeekThinking) body.thinking = { type: "disabled" };
  }
  return body;
}

function completionUrl(baseUrl, wireApi) {
  return wireApi === "responses"
    ? responsesUrl(baseUrl)
    : chatCompletionsUrl(baseUrl);
}

function withoutStructuredOutput(body, wireApi) {
  const retryBody = { ...body };
  if (wireApi === "responses") delete retryBody.text;
  else delete retryBody.response_format;
  return retryBody;
}

function structuredOutputUnsupported(text = "") {
  return /Structured response content must be a string|response_format|json_object|json mode is not supported|text\.format|invalid input/i.test(
    String(text || "")
  );
}

function safeProviderErrorText(text = "", secrets = []) {
  let result = String(text || "");
  for (const secret of secrets) {
    const value = String(secret || "");
    if (value.length >= 4) result = result.split(value).join("[REDACTED]");
  }
  return result
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+/gi, "Bearer [REDACTED]")
    .slice(0, 200);
}

function responseModelInfo(json, requestedModel, wireApi) {
  const nonnegative=value=>Number.isFinite(value)&&value>=0?value:null;
  return {
    requestedModel: String(requestedModel || "").slice(0, 160),
    reportedModel: typeof json?.model === "string" ? json.model.trim().slice(0, 160) : "",
    wireApi,
    responseId: typeof json?.id === 'string' ? json.id.slice(0,200) : '',
    systemFingerprint: typeof json?.system_fingerprint === 'string' ? json.system_fingerprint.slice(0,200) : '',
    finishReason: json?.choices?.[0]?.finish_reason || json?.status || '',
    cachedPromptTokens: nonnegative(json?.usage?.prompt_tokens_details?.cached_tokens ?? json?.usage?.input_tokens_details?.cached_tokens),
    reasoningTokens: nonnegative(json?.usage?.completion_tokens_details?.reasoning_tokens ?? json?.usage?.output_tokens_details?.reasoning_tokens),
    usage: Object.fromEntries(['prompt_tokens','completion_tokens','total_tokens','input_tokens','output_tokens']
      .filter(key=>Number.isFinite(json?.usage?.[key])&&json.usage[key]>=0).map(key=>[key,json.usage[key]]))
  };
}

// A failed connection may be retried once within the same execution budget.
// Only retry errors that indicate the connection could not be established;
// HTTP replies, partial bodies and ambiguous socket disconnects are recorded.
const connectionFailureCodes = new Set([
  'UND_ERR_CONNECT_TIMEOUT', 'ETIMEDOUT', 'ECONNREFUSED',
  'ENETUNREACH', 'EHOSTUNREACH', 'EAI_AGAIN', 'ENOTFOUND'
]);
function networkFailureCode(error) {
  if(error?.cause?.code==='ECONNRESET'&&/before secure TLS connection was established/i.test(String(error.cause.message||'')))return 'TLS_CONNECT_RESET';
  const code = String(error?.cause?.code || error?.code || '');
  if (/^[A-Z0-9_]{2,48}$/.test(code)) return code;
  const nested = error?.cause?.errors;
  if (Array.isArray(nested)) {
    const codes = [...new Set(nested.map(e => String(e?.code || '')))];
    if (codes.length && codes.every(c => connectionFailureCodes.has(c))) return codes[0];
  }
  return '';
}
connectionFailureCodes.add('TLS_CONNECT_RESET');

function retryAfterMs(res,clock=Date.now){
  const raw=res.headers?.get?.('retry-after');if(!raw)return null;
  const seconds=Number(raw);const ms=Number.isFinite(seconds)?seconds*1000:Date.parse(raw)-clock();
  return Number.isFinite(ms)&&ms>0?Math.min(300000,Math.ceil(ms)):null;
}
function modelIdentityMatch(requested,reported,baseUrl){
  if(reported===requested)return 'exact';
  const origin=new URL(baseUrl).origin;
  if(origin==='https://chat.ecnu.edu.cn'&&requested==='ecnu-max'&&reported==='deepseek-flash')return 'ecnu_gateway_alias';
  if(origin==='https://api.deepseek.com'&&/^deepseek-(?:v4(?:\.1)?-)?flash$/i.test(requested)
      &&/^deepseek-(?:v4(?:\.1)?-)?flash(?:-\d+)?$/i.test(reported))return 'dated_snapshot';
  // A named official model may resolve to its dated snapshot; a pinned
  // snapshot or unrelated model must still match exactly.
  if(origin==='https://api.openai.com'&&!/-\d{4}-\d{2}-\d{2}$/.test(requested)
      &&reported.startsWith(requested+'-')&&/^\d{4}-\d{2}-\d{2}$/.test(reported.slice(requested.length+1)))return 'dated_snapshot';
  return 'mismatch';
}

// OpenAI-compatible adapter for providers such as Innospark (`POST /v1/chat/completions`).
async function compatibleComplete({ system, user, jsonHint, maxTokens }) {
  return completeChat({system,user,jsonHint,maxTokens,totalTimeoutMs:55000});
}

// Mock provider: composes a deterministic Chinese narration from a "draft" payload embedded in the user prompt.
// The user prompt template that calls this MUST embed a JSON block tagged `<<<plan_json>>> ... <<<end>>>`.
function mockComplete({ user }) {
  const planMatch = String(user || "").match(/<<<plan_json>>>([\s\S]*?)<<<end>>>/);
  let plan = {};
  if (planMatch) {
    try { plan = JSON.parse(planMatch[1]); } catch { plan = {}; }
  }
  const lines = [];
  if (plan.openingNote) lines.push(plan.openingNote);
  if (Array.isArray(plan.skip) && plan.skip.length) {
    const titles = plan.skip.slice(0, 3).map((unit) => `「${unit.title}」`).join("、");
    lines.push(`你在「${plan.chapterTitle || "本章前测"}」里的答题情况看起来已经掌握得不错，要不要先跳过 ${titles} 这一组直接进入下一个挑战？这些环节会保留入口，随时可以回来补。`);
  }
  if (Array.isArray(plan.remediate) && plan.remediate.length) {
    const items = plan.remediate.slice(0, 2).map((unit) => `「${unit.title}」（${unit.modality === "visual" ? "图像版" : unit.modality === "symbolic" ? "公式版" : "对比版"}）`).join("、");
    lines.push(`刚刚的后测里 ${plan.weakConcepts || "几个概念"} 看起来还没踩稳。想换一种方式再走一遍吗？我推荐 ${items}，换个视角试试。`);
  }
  if (Array.isArray(plan.extension) && plan.extension.length) {
    const extItem = plan.extension[0];
    lines.push(`如果还有兴趣，可以提前走一步到「${extItem.chapterTitle}」的入口「${extItem.title}」，先看看下一章的全景图，再决定要不要深入。我只解锁一步，避免一次走太远。`);
  }
  if (!lines.length) lines.push("整体表现稳定，按当前路线继续就好。");
  return { provider: "mock", text: lines.join("\n\n") };
}

async function completeChat(options = {}) {
  const which=String(options.provider||provider()).toLowerCase();
  if(!isLiveProvider(which))return mockComplete(options);
  const queuedAt=Date.now();
  const config=liveConfig(options.model,{...options,provider:which}),breaker=require('./model-circuit-breaker').shared;
  const totalBudget=Number.isFinite(options.totalTimeoutMs)?Math.max(1,options.totalTimeoutMs):null;
  const executionBudget=Number.isFinite(options.timeoutMs)?Math.max(1,options.timeoutMs):45000;
  const credentialId=require('node:crypto').createHash('sha256').update(config.apiKey).digest('hex');
  const circuitKey=JSON.stringify([which,config.baseUrl,config.model,credentialId]);
  try{breaker.check(circuitKey);}catch(error){error.modelTiming={queueMs:0,executionMs:0};throw error;}
  return require('./model-scheduler').shared.run(async()=>{
    if(options.signal?.aborted)throw options.signal.reason;
    const queueMs=Date.now()-queuedAt;
    const remaining=totalBudget===null?executionBudget:Math.min(executionBudget,totalBudget-queueMs);
    if(remaining<=0)throw Object.assign(new Error('Model request deadline exceeded while queued'),{code:'MODEL_QUEUE_TIMEOUT'});
    const ticket=breaker.begin(circuitKey);
    const controller=new AbortController();
    const abort=()=>controller.abort(Object.assign(new Error('Model request cancelled'),{code:'MODEL_CANCELLED',name:'AbortError'}));
    options.signal?.addEventListener('abort',abort,{once:true});
    if(options.signal?.aborted)abort();
    const timeout=setTimeout(()=>controller.abort(Object.assign(new Error('Model execution timed out'),{code:'MODEL_EXECUTION_TIMEOUT'})),remaining);
    try{const result=await completeChatNow({...options,model:config.model,baseUrl:config.baseUrl,apiKey:config.apiKey,wireApi:config.wireApi,signal:controller.signal});breaker.finish(ticket);return {...result,modelInfo:{...result.modelInfo,queueMs,executionMs:Date.now()-queuedAt-queueMs}};}
    catch(error){breaker.finish(ticket,error);error.modelTiming={queueMs,executionMs:Date.now()-queuedAt-queueMs};throw error;}
    finally{clearTimeout(timeout);options.signal?.removeEventListener('abort',abort);}
  },{signal:options.signal,onQueue:options.onQueue,queueBudgetMs:totalBudget===null?undefined:Math.min(totalBudget,Math.max(1000,totalBudget-Math.min(executionBudget,30000)))}).catch(error=>{error.modelTiming??={queueMs:Date.now()-queuedAt,executionMs:0};throw error;});
}

async function completeChatNow({
  system,
  user,
  jsonHint = false,
  maxTokens = 600,
  model,
  signal,
  provider: providerOverride,
  baseUrl,
  apiKey,
  wireApi,
  configFile,
  temperature,
  enableThinking,
  requireModelIdentity = false,
  retryTransientHttp = false
} = {}) {
  const which = String(providerOverride || provider()).toLowerCase();
  if (!isLiveProvider(which)) return mockComplete({ system, user, jsonHint });
  const {
    baseUrl: selectedBaseUrl,
    apiKey: selectedApiKey,
    model: selectedModel,
    wireApi: selectedWireApi
  } = liveConfig(model, { baseUrl, apiKey, wireApi, configFile, provider:which });
  const systemContent = jsonHint
    ? `${system || ""}\n\nReturn only valid JSON. Do not wrap it in markdown fences.`
    : system || "";
  const body = completionRequest({
    wireApi: selectedWireApi,
    model: selectedModel,
    system: systemContent,
    user,
    jsonHint,
    maxTokens,
    temperature,
    enableThinking
  });
  let attempts = 0;
  let connectionRetryCode = '';
  let httpRetryStatus = null;
  const request = async (payload) => {
    const send = () => {
      attempts++;
      return fetch(completionUrl(selectedBaseUrl, selectedWireApi), {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${selectedApiKey}` },
        body: JSON.stringify(payload),
        signal
      });
    };
    try {
      return await send();
    } catch (error) {
      const code = networkFailureCode(error);
      if (signal?.aborted || connectionRetryCode || !connectionFailureCodes.has(code)) {
        error.transport = { attempts, networkFailureCode: code, connectionRetryCode };
        throw error;
      }
      connectionRetryCode = code;
      await require('node:timers/promises').setTimeout(300 + Math.floor(Math.random() * 301), undefined, {signal});
      try {
        return await send();
      } catch (retryError) {
        retryError.transport = { attempts, networkFailureCode: networkFailureCode(retryError), connectionRetryCode };
        throw retryError;
      }
    }
  };
  const requestStarted=Date.now();
  const httpError=(res,txt)=>Object.assign(new Error(`OpenAI-compatible Chat HTTP ${res.status}: ${safeProviderErrorText(txt,[selectedApiKey])}`),
    {code:'MODEL_HTTP_ERROR',status:res.status,retryAfterMs:retryAfterMs(res),transport:{attempts,connectionRetryCode,httpRetryStatus}});
  const requestWithHttpRetry=async payload=>{
    let res=await request(payload);
    if(retryTransientHttp&&!httpRetryStatus&&attempts<3&&[429,502,503,504,522].includes(res.status)&&!signal?.aborted){
      const backoff=retryAfterMs(res);
      if(backoff===null||backoff<=3000){
        httpRetryStatus=res.status;
        await res.body?.cancel?.().catch(()=>{});
        await require('node:timers/promises').setTimeout(Math.max(backoff||0,350+Math.floor(Math.random()*351)),undefined,{signal});
        res=await request(payload);
      }
    }
    return res;
  };
  let res = await requestWithHttpRetry(body);
  if (
    !res.ok && [400,422].includes(res.status)
    && jsonHint
    && (body.response_format || body.text?.format)
  ) {
    const txt = await res.text().catch(() => "");
    if (structuredOutputUnsupported(txt)) {
      res = await requestWithHttpRetry(withoutStructuredOutput(body, selectedWireApi));
    } else {
      throw httpError(res,txt);
    }
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw httpError(res,txt);
  }
  const headersMs=Date.now()-requestStarted;
  let json;
  try{json=await res.json();}catch(error){error.transport={attempts,connectionRetryCode,httpRetryStatus,headersMs,networkFailureCode:networkFailureCode(error),phase:'response_body'};throw error;}
  if(json?.choices?.[0]?.finish_reason==='length'||json?.status==='incomplete')
    throw Object.assign(new Error('Model output was truncated'),{code:'MODEL_OUTPUT_INCOMPLETE'});
  const text = requireResponseText(json);
  const identityMatch=modelIdentityMatch(selectedModel,String(json?.model||'').trim(),selectedBaseUrl);
  if(requireModelIdentity&&identityMatch==='mismatch')
    throw Object.assign(new Error('Model identity did not match the fixed course model'),{
      code:'MODEL_IDENTITY_MISMATCH',requestedModel:selectedModel,reportedModel:String(json?.model||'').slice(0,160)});
  return { provider: which, text, modelInfo: {...responseModelInfo(json, selectedModel, selectedWireApi),
    identityMatch,transport:{headersMs,bodyMs:Date.now()-requestStarted-headersMs,attempts,connectionRetryCode,...(httpRetryStatus?{httpRetryStatus}:{})},
    generationControls:{enableThinking:body.enable_thinking??null,thinkingMode:body.thinking?.type??null,reasoningEffort:body.reasoning?.effort??null},
    temperature: body.temperature ?? null, maxTokens: body.max_output_tokens ?? body.max_tokens} };
}

module.exports = {
  complete,
  completeChat,
  provider,
  runtimeInfo,
  _internals: {
    responseTextFromChatCompletion,
    requireResponseText,
    normalizeWireApi,
    completionRequest,
    completionUrl,
    endpointConfig,
    parseLlmConfigText,
    readLlmConfigFile,
    safeProviderErrorText
  }
};
