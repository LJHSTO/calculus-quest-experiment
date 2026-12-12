'use strict';

const instrument = structuredClone(require('./three-arm-measures-r54'));
instrument.version = 'three-arm-measures-functions-r55';
instrument.origin = '实验问卷修改对照表 · 新问卷 · 2026-12-11';
instrument.changeLog = [
  'B01–B17 在数学前测前填写，B18 在操作指引后、查看配置前单独作答。',
  'P01–P26 在后测与最终回顾后填写，A 组跳过 P24。',
  '随访任务完成后按条件展示 F01–F07②。报名问卷 R01–R13 由问卷星收集。'
];
const previous = instrument.surveys;
const surveys = [];
const confidence = ['完全没有把握', '把握较小', '有一些把握', '把握较大', '很有把握'];
const agreement = ['非常不同意', '不同意', '既不同意也不反对', '同意', '非常同意'];
const interest = ['非常不同意', '比较不同意', '既不同意也不反对', '比较同意', '非常同意'];
const experience = ['完全不符合', '比较不符合', '一般', '比较符合', '完全符合'];

function add(code, id, construct, text, section, measurementRole, responses, extra = {}) {
  const baseline = code.startsWith('B');
  const time = code === 'B18' ? '操作指引后' : baseline ? '前测前' : '即时后测后';
  const stageLabel = code === 'B18' ? '操作指引介绍后、查看组别配置前'
    : baseline ? '知情同意后、数学前测前' : '独立数学后测和最终回顾后';
  const appliesTo = code === 'P24' ? ['B', 'C'] : ['A', 'B', 'C'];
  const response = Array.isArray(responses)
    ? { type: 'rating', responseLabels: responses, scale: responses.map((label, i) => `${i + 1} ${label}`).join('；') }
    : { type: 'choice', scale: '单选', options: responses.options };
  surveys.push({ code, id, construct, text, section, measurementRole, time, stageLabel,
    group: appliesTo.join(' '), appliesTo, purpose: construct, status: '研究方案问卷',
    researchUse: 'formal_and_preview', ...response, ...extra });
}


add("B01", "ai_experience", "AI 学习使用频率",
  "过去 30 天里，有多少天你用 AI 帮自己学习？",
  "使用 AI 学习的经历", "baseline_descriptor", { options: ["0 天", "1–3 天", "4–11 天", "12–21 天", "22–30 天"] });
add("B02", "pa_experience", "主动式 AI 使用经验",
  "过去 30 天使用 AI 学习时，在你还没主动提问之前，AI 主动给你提示或建议过多少次？",
  "使用 AI 学习的经历", "baseline_descriptor", { options: ["0 次", "1–2 次", "3–5 次", "6 次及以上", "记不清"] },
  { showIf: { id: 'ai_experience', values: [2, 3, 4, 5] } });

add("B03", "baseline_efficacy_rule", "独立数学任务信心 · 规则比较",
  "不用 AI 帮忙，我有把握比较两套计算规则，判断它们是否描述了完全相同的输入和输出关系。",
  "独立做数学题的把握", "baseline_task_efficacy", confidence,
  { pairedCode: "P01" });
add("B04", "baseline_efficacy_nearby", "独立数学任务信心 · 图像判断",
  "不用 AI 帮忙，我有把握从一张新的坐标图读出靠近某个位置时的数值变化。",
  "独立做数学题的把握", "baseline_task_efficacy", confidence,
  { pairedCode: "P02" });
add("B05", "baseline_efficacy_evidence", "独立数学信心：证据判断",
  "不用 AI 帮忙，有人根据几个观测值说整段都在上升，我有把握判断这些记录够不够。",
  "独立做数学题的把握", "baseline_task_efficacy", confidence,
  { pairedCode: "P03" });

add("B06", "baseline_ai_hint", "AI 辅助数学学习信心：利用提示",
  "做数学题卡住时，如果 AI 只给我一点线索，我有把握根据这条线索自己试着做下一步。",
  "借助 AI 学习的把握", "ai_assisted_task_efficacy", confidence,
  { pairedCode: "P04" });
add("B07", "baseline_ai_graph", "AI 辅助数学学习信心：读图",
  "如果 AI 提醒我关注坐标图中的某个位置，我有把握回到图上找到提示所指的信息。",
  "借助 AI 学习的把握", "ai_assisted_task_efficacy", confidence,
  { pairedCode: "P05" });
add("B08", "baseline_ai_verify", "AI 辅助数学学习信心：核查",
  "如果不确定 AI 对数学题的解释是否正确，我有把握用题目里的图像或数据核对它的解释。",
  "借助 AI 学习的把握", "ai_assisted_task_efficacy", confidence,
  { pairedCode: "P06" });

add("B09", "baseline_srl_locate", "SRL 信心：定位困难",
  "在独立做数学题卡住时，我有把握指出自己具体卡在哪一步。",
  "独立调整解题方法的把握", "self_regulation_efficacy", confidence,
  { pairedCode: "P07" });
add("B10", "baseline_srl_monitor", "SRL 信心：监控进展",
  "在独立解题过程中，我有把握判断自己的思路是否在推进解题。",
  "独立调整解题方法的把握", "self_regulation_efficacy", confidence,
  { pairedCode: "P08" });
add("B11", "baseline_srl_adjust", "SRL 信心：调整方法",
  "在独立解题发现当前方法无效时，我有把握调整自己的做法。",
  "独立调整解题方法的把握", "self_regulation_efficacy", confidence,
  { pairedCode: "P09" });

add("B12", "prior_trust_correctness", "知点信任：提示正确性",
  "我相信主动式 AI 学习助手提供的数学提示通常是正确的。",
  "对主动式 AI 学习助手的看法", "prior_ai_trust", agreement,
  { pairedCode: "P10" });
add("B13", "prior_trust_detection", "知点信任：判断需要",
  "我相信主动式 AI 学习助手能比较可靠地判断我什么时候确实需要帮助。",
  "对主动式 AI 学习助手的看法", "prior_ai_trust", agreement,
  { pairedCode: "P11" });
add("B14", "prior_trust_goal", "知点信任：帮助目标",
  "我相信主动式 AI 学习助手会以帮助我理解题目为目标，而不是只让我更快得到答案。",
  "对主动式 AI 学习助手的看法", "prior_ai_trust", agreement,
  { pairedCode: "P12" });

add("B15", "baseline_interest_curiosity", "数学兴趣：当下求知兴趣",
  "在学习函数图像时，我会想弄明白图像为什么会这样变化。",
  "学习函数图像的兴趣", "math_interest", interest,
  { pairedCode: "P13" });
add("B16", "baseline_interest_explore", "数学兴趣：继续探索意愿",
  "我会愿意在学习后尝试一道和函数图像有关的新题。",
  "学习函数图像的兴趣", "math_interest", interest,
  { pairedCode: "P14" });

add("B17", "proactive_preference", "主动帮助方式偏好",
  "做数学练习时，如果学习助手判断你可能需要帮助，你最希望它怎么做？",
  "希望怎样获得帮助", "baseline_descriptor", { options: ["等我自己提问", "先问我要不要提示，再由我决定", "直接给一条简短提示，我可以不看", "没有明确偏好。"] });

add("B18", "baseline_rule_boundary", "知点规则理解：主动介入的任务边界",
  "小林在平台上进行独立数学前测，做一道函数图像题时停了很久，也没有主动求助。知点会不会因为这次停留主动弹出解题帮助？",
  "知点的帮助规则", "rule_boundary", { options: ["A 会，停得久就会弹出", "B 不会，当前是独立测验", "C 会，除非本人先关闭帮助", "D 不确定。"] },
  { pairedCode: "P15" });

add("P01", "efficacy_rule", "独立数学信心：规则比较",
  "不用 AI 帮忙，我有把握比较两套计算规则，判断它们是否描述了完全相同的输入和输出关系。",
  "独立做数学题的把握", "exploratory_task_efficacy", confidence,
  { pairedCode: "B03" });
add("P02", "efficacy_nearby", "独立数学信心：图像判断",
  "不用 AI 帮忙，我有把握从一张新的坐标图读出靠近某个位置时的数值变化。",
  "独立做数学题的把握", "exploratory_task_efficacy", confidence,
  { pairedCode: "B04" });
add("P03", "efficacy_evidence", "独立数学信心：证据判断",
  "不用 AI 帮忙，有人根据几个观测值说整段都在上升，我有把握判断这些记录够不够。",
  "独立做数学题的把握", "exploratory_task_efficacy", confidence,
  { pairedCode: "B05" });

add("P04", "ai_hint", "AI 辅助数学学习信心：利用提示",
  "做数学题卡住时，如果 AI 只给我一点线索，我有把握根据这条线索自己试着做下一步。",
  "借助 AI 学习的把握", "ai_assisted_task_efficacy", confidence,
  { pairedCode: "B06" });
add("P05", "ai_graph", "AI 辅助数学学习信心：读图",
  "如果 AI 提醒我关注坐标图中的某个位置，我有把握回到图上找到提示所指的信息。",
  "借助 AI 学习的把握", "ai_assisted_task_efficacy", confidence,
  { pairedCode: "B07" });
add("P06", "ai_verify", "AI 辅助数学学习信心：核查",
  "如果不确定 AI 对数学题的解释是否正确，我有把握用题目里的图像或数据核对它的解释。",
  "借助 AI 学习的把握", "ai_assisted_task_efficacy", confidence,
  { pairedCode: "B08" });

add("P07", "srl_locate", "SRL 信心：定位困难",
  "在独立做数学题卡住时，我有把握指出自己具体卡在哪一步。",
  "独立调整解题方法的把握", "self_regulation_efficacy", confidence,
  { pairedCode: "B09" });
add("P08", "srl_monitor", "SRL 信心：监控进展",
  "在独立解题过程中，我有把握判断自己的思路是否在推进解题。",
  "独立调整解题方法的把握", "self_regulation_efficacy", confidence,
  { pairedCode: "B10" });
add("P09", "srl_adjust", "SRL 信心：调整方法",
  "在独立解题发现当前方法无效时，我有把握调整自己的做法。",
  "独立调整解题方法的把握", "self_regulation_efficacy", confidence,
  { pairedCode: "B11" });

add("P10", "post_trust_correctness", "知点信任：提示正确性",
  "根据今天的体验，我相信知点给出的数学提示通常是正确的。",
  "使用知点后的看法", "experienced_ai_trust", agreement,
  { pairedCode: "B12" });
add("P11", "post_trust_detection", "知点信任：判断需要",
  "根据今天的体验，我相信知点能比较可靠地判断我什么时候确实需要帮助。",
  "使用知点后的看法", "experienced_ai_trust", agreement,
  { pairedCode: "B13" });
add("P12", "post_trust_goal", "知点信任：帮助目标",
  "根据今天的体验，我相信知点提供帮助是为了让我理解题目，而不是只让我更快得到答案。",
  "使用知点后的看法", "experienced_ai_trust", agreement,
  { pairedCode: "B14" });

add("P13", "interest_curiosity", "数学兴趣：当下求知兴趣",
  "学习函数图像时，我想弄明白图像为什么会这样变化。",
  "学习函数图像的兴趣", "math_interest", interest,
  { pairedCode: "B15" });
add("P14", "interest_explore", "数学兴趣：继续探索意愿",
  "我愿意尝试一道和函数图像有关的新题。",
  "学习函数图像的兴趣", "math_interest", interest,
  { pairedCode: "B16" });

add("P15", "post_rule_boundary", "知点规则理解：主动介入的任务边界",
  "小赵在平台上进行独立数学后测，做一道数表趋势题时反复查看题目，也没有主动求助。知点会不会因为这些操作主动弹出解题帮助？",
  "知点的帮助规则", "rule_boundary", { options: ["A 不会，当前是独立测验", "B 会，反复看题就会弹出", "C 会，除非本人先关闭帮助", "D 不确定。"] },
  { pairedCode: "B18" });

add("P16", "autonomy1", "自主需要：自主决定",
  "刚才学习时，我觉得自己能够自主决定怎样学习。",
  "回想刚才的学习", "secondary_autonomy_satisfaction", experience);
add("P17", "autonomy19", "自主需要：有机会做感兴趣的事",
  "刚才的学习活动中，我有机会做自己真正感兴趣的事。",
  "回想刚才的学习", "secondary_autonomy_satisfaction", experience);
add("P18", "competence5", "能力需要：做好任务",
  "刚才学习时，我觉得自己能做好这些任务。",
  "回想刚才的学习", "secondary_competence_satisfaction", experience);
add("P19", "competence23", "能力需要：应对难题",
  "刚才遇到较难的任务时，我也觉得自己有能力完成。",
  "回想刚才的学习", "secondary_competence_satisfaction", experience);

add("P20", "agent_control", "感知帮助控制：拒绝主动帮助",
  "今天学习时，知点主动提供帮助后，如果我想先自己做，我可以选择不接受这次帮助。",
  "知点的主动帮助", "exploratory_single_item", experience,
  { allowNotApplicable: true, notApplicableLabel: "今天没遇到主动帮助", unableToJudgeLabel: "遇到过但无法判断" });
add("P21", "missed_proactive_help", "D1 感知需要匹配",
  "今天正式学习时，有没有一次你希望知点主动帮你，但它没有在你需要的时候出现？",
  "知点的主动帮助", "perceived_need_match", { options: ["有，至少有一次没及时出现", "我有过想让知点主动帮忙的时候，它都及时出现了", "我今天没有希望知点主动帮忙的时候", "记不清"] });
add("P22", "agent_fit_timing", "D2 介入时机体验",
  "知点主动出现的时机，适合我当时的学习进度。",
  "知点的主动帮助", "exploratory_dimension_experience", experience,
  { dimension: 'D2', allowNotApplicable: true, notApplicableLabel: "今天没有遇到知点主动出现" });
add("P23", "disruption", "感知打扰",
  "今天学习时，知点主动出现的邀请或提示打断了我的思路。",
  "知点的主动帮助", "exploratory_single_item", experience,
  { allowNotApplicable: true, notApplicableLabel: "今天没有遇到主动邀请或提示" });
add("P24", "configuration_burden", "设置负担",
  "今天决定怎样设置知点，让我感到费力。",
  "知点的主动帮助", "configuration_experience", experience);

add("P25", "mc_configuration_permission", "实验条件核对：配置权限",
  "这次学习中，我能否自行选择或调整知点的帮助设置？",
  "确认刚才的使用流程", "manipulation_check", { options: ["可以，在系统提供的设置步骤中自行选择或调整", "不可以，只能查看统一设置", "不记得或不确定。"] });
add("P26", "mc_linked_review", "实验条件核对：回顾方式",
  "到了回顾环节，你看到的是怎样的页面？",
  "确认刚才的使用流程", "manipulation_check", { options: ["页面把我的设置、知点的帮助和后续作答连在一起", "页面请我自己回想刚才的学习经历", "没有看到或记不清", "页面显示这段学习没有可回顾的帮助记录。"] });

const references = [
  [["B03", "B04", "B05", "B06", "B07", "B08", "P01", "P02", "P03", "P04", "P05", "P06"],
    "Bandura (2006), Guide for Constructing Self-Efficacy Scales（任务自我效能编题原则）；Pajares & Miller (1994)（数学解题自我效能）https://doi.org/10.1037/0022-0663.86.2.193"],
  [["B09", "B10", "B11", "P07", "P08", "P09"],
    "Usher & Pajares (2008), Self-Efficacy for Self-Regulated Learning: A Validation Study\nhttps://doi.org/10.1177/0013164407308475"],
  [["B12", "B13", "B14", "P10", "P11", "P12"],
    "Lee & See (2004)（表现、过程、目标）https://doi.org/10.1518/hfes.46.1.50_30392；Kohn 等 (2021)\nhttps://doi.org/10.3389/fpsyg.2021.604977"],
  [["B15", "B16", "P13", "P14"],
    "Linnenbrink-Garcia 等 (2010), Measuring Situational Interest in Academic Domains\nhttps://doi.org/10.1177/0013164409355699"],
  [["B17", "P20", "P22", "P23"],
    "Amershi 等 (2019), Guidelines for Human-AI Interaction（交互设计参考）https://doi.org/10.1145/3290605.3300233"],
  [["P16", "P17", "P18", "P19"],
    "Chen 等 (2015), Basic Psychological Need Satisfaction and Frustration Scale（学习情境改写）https://doi.org/10.1007/s11031-014-9450-1"],
  [["P21"],
    "Amershi 等 (2019), Guidelines for Human-AI Interaction（参考指南 3 根据情境选择介入时机）\nhttps://doi.org/10.1145/3290605.3300233"],
];
for (const [codes, source] of references) {
  for (const item of surveys) if (codes.includes(item.code)) item.source = source;
}

const followup = previous.filter(item => item.time === '三天后主要测验完成后');
const followupItems = [
  ["F01", "额外学习到访间隔的额外暴露"],
  ["F02", "学习时长估计额外投入时间"],
  ["F03", "学习途径额外学习来源"],
  ["F04①", "数学测验外援独立测量条件"],
  ["F04②", "调节任务外援行为任务的外部帮助"],
  ["F05", "作答异常影响完成的事件"],
  ["F06", "异常细节发生环节及原因"],
  ["F07", "同伴交流"],
  ["F07②", "讨论内容"],
];
for (const [index, item] of followup.entries()) {
  [item.code, item.construct] = followupItems[index];
  item.appliesTo = ['A', 'B', 'C'];
  item.stageLabel = '随访任务完成后';
  if (item.section === '这三天的学习') item.section = '两次到访之间的学习';
  if (item.code === 'F04②') item.text = '做两道调节任务和配置情境时，你用了哪些任务页面以外的帮助？';
}
instrument.surveys = [...surveys, ...previous.filter(q => q.time === '中段回顾后的决定'), ...followup];
instrument.surveyGroups = {
  autonomySatisfaction: ['autonomy1', 'autonomy19'],
  competenceSatisfaction: ['competence5', 'competence23']
};
instrument.ruleKeys = { B18: 2, P15: 1 };
instrument.scoringNotes = {
  needs: '自主与能力各两题，分别计算完整作答的均值。',
  efficacy: '独立数学、AI 辅助数学、自我调节信心各三题，分别前后配对。',
  trust: '三项预期信任与三项体验信任按维度对照，数学兴趣两项单独配对。',
  boundary: 'B18 选 B、P15 选 A 各记 1，其余记 0，D 另记不确定。',
  missing: 'P20 分列未遇到与无法判断。跳题及 A 组的 P24 记为按设计不适用。',
  manipulationChecks: 'P25、P26 对照实际权限和回顾页面，逐组报告。',
  singleItems: '使用经历、帮助偏好与 P20 至 P26 分项描述。'
};

// Registration and consent are administered externally in 问卷星.
instrument.registration = [
  { code: "R01", construct: "阅读说明及报名意愿", text: "你是否已阅读本页研究说明及知情同意书，并愿意继续填写报名信息？",
    scale: "单选：①已阅读，愿意继续 ②还有疑问，希望先咨询 ③不愿继续", rule: "必答。②显示咨询方式后结束，③直接结束。正式签署放在末尾。" },
  { code: "R02", construct: "年龄资格与背景", text: "你的年龄段是？",
    scale: "单选：①未满18周岁 ②18–19岁 ③20–21岁 ④22–23岁 ⑤24岁及以上", rule: "必答。①结束；其余选项同时用于筛查和样本描述。" },
  { code: "R03", construct: "在读资格", text: "你目前是否为在读本科生？",
    scale: "单选：①是 ②否", rule: "必答。②结束。" },
  { code: "R04", construct: "专业类别与入组资格", text: "你的专业属于以下哪一类？",
    scale: "单选：文学／历史学／哲学／法学／教育学／艺术学／外语／新闻传播／社会学／理学／工学／医学／农学／经济学／金融学／统计学／大一必修微积分的管理类专业／其他／不确定，希望研究人员核对", rule: "必答。按正式实验既定的专业排除名单设置跳转；选「其他」或「不确定」可继续，标记人工核对。" },
  { code: "R05", construct: "学校", text: "你目前就读的学校是？",
    scale: "单行填空，填写学校全称", rule: "通过前面筛查后必答。" },
  { code: "R06", construct: "专业名称", text: "你目前就读的专业全称是？",
    scale: "单行填空，填写实际专业名称", rule: "必答。用于核对 R04；类别与专业名称不一致时，由工作人员核实。" },
  { code: "R07", construct: "大学数学学习经历", text: "你此前是否接触或学习过大学微积分或高等数学？",
    scale: "单选：①从未接触 ②仅零散接触过，未系统学习 ③正在或已经系统学习 ④不确定", rule: "必答。③不符合资格；②④标记，由主试按正式实验标准在分组前核对。" },
  { code: "R08", construct: "高中数学基础", text: "高中阶段，你接触过「极限」的概念吗？例如 lim 记号或「无限趋近」。",
    scale: "单选：①接触过 ②没有接触过 ③记不清", rule: "必答。仅记录背景，不作为排除条件。" },
  { code: "R09", construct: "重复参与", text: "你此前是否参加过 Calculus Quest 平台的相关测试？",
    scale: "单选：①没有 ②参加过 ③不确定", rule: "必答。②结束，③标记人工核对。" },
  { code: "R10", construct: "时间与设备", text: "你能否到华东师范大学参加首日约 90 分钟的线下活动，并在约三天后预约一个时段，线上完成约 30 分钟的后续任务？",
    scale: "单选：①可以 ②不可以 ③需要先确认安排", rule: "必答。②结束；③标记为待确认，由工作人员联系。" },
  { code: "R11", construct: "姓名与身份核对", text: "请填写你的真实姓名，并在问卷末尾签署相同的姓名。",
    scale: "单行填空", rule: "必答。姓名用于报名和签署核对；进入实验后，平台昵称使用主试发放的 CQ 编号。" },
  { code: "R12", construct: "联系方式", text: "请填写一个真实有效、方便联系的微信号或手机号。",
    scale: "单行填空。题下说明：用于告知筛选结果、安排实验、提醒后续任务及联系发放报酬。", rule: "必答。姓名、联系方式与去标识化研究数据分开管理。" },
  { code: "R13", construct: "知情同意签署", text: "请确认：「我已阅读并理解知情同意书，了解两次任务的安排及联系方式的用途。如有疑问，已获得解答。我自愿参加本研究，并知晓提交报名后需等待入选通知。」确认后，请签署本人真实姓名。",
    scale: "电子签署", rule: "必答。签署姓名与 R11 一致；提交报名不等于已入选。" },
].map(item => ({ ...item, id: 'registration_' + item.code, purpose: item.rule }));

module.exports = instrument;
