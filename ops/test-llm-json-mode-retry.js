const assert = require("node:assert/strict");

const originalFetch = global.fetch;
const originalEnv = {
  LLM_PROVIDER: process.env.LLM_PROVIDER,
  OPENAI_COMPATIBLE_API_KEY: process.env.OPENAI_COMPATIBLE_API_KEY,
  OPENAI_COMPATIBLE_BASE_URL: process.env.OPENAI_COMPATIBLE_BASE_URL,
  OPENAI_COMPATIBLE_MODEL: process.env.OPENAI_COMPATIBLE_MODEL,
  OPENAI_COMPATIBLE_WIRE_API: process.env.OPENAI_COMPATIBLE_WIRE_API,
  OPENAI_COMPATIBLE_ENABLE_THINKING: process.env.OPENAI_COMPATIBLE_ENABLE_THINKING
};

process.env.LLM_PROVIDER = "openai-compatible";
process.env.OPENAI_COMPATIBLE_API_KEY = "test-key";
process.env.OPENAI_COMPATIBLE_BASE_URL = "https://api.siliconflow.cn/v1";
process.env.OPENAI_COMPATIBLE_MODEL = "Qwen/Qwen3.5-35B-A3B";
process.env.OPENAI_COMPATIBLE_WIRE_API = "chat-completions";
process.env.OPENAI_COMPATIBLE_ENABLE_THINKING = "";

const requests = [];
global.fetch = async (_url, options = {}) => {
  requests.push(JSON.parse(options.body || "{}"));
  if (requests.length === 1) {
    return {
      ok: false,
      status: 400,
      text: async () => JSON.stringify({
        code: 20024,
        message: "Json mode is not supported for this model."
      })
    };
  }
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content: '{"action":"stay_silent","confidence":0.8}' } }]
    })
  };
};

(async () => {
  try {
    delete require.cache[require.resolve("../lib/llm")];
    const llm = require("../lib/llm");
    const result = await llm.completeChat({
      system: "Return JSON.",
      user: "Stay silent.",
      jsonHint: true,
      maxTokens: 80
    });

    assert.equal(requests.length, 2, "unsupported JSON mode should retry exactly once");
    assert.deepEqual(requests[0].response_format, { type: "json_object" });
    assert.equal(requests[0].enable_thinking, false, "structured Qwen grading must reserve tokens for the JSON answer");
    assert.equal(requests[1].response_format, undefined);
    assert.equal(requests[1].enable_thinking, false);
    assert.equal(result.text, '{"action":"stay_silent","confidence":0.8}');
    const deepseek = llm._internals.completionRequest({wireApi:'chat-completions',model:'DeepSeek-V4-Flash',system:'Return JSON.',user:'Synthetic request',jsonHint:true,maxTokens:600});
    assert.deepEqual(deepseek.thinking,{type:'disabled'},'Bounded DeepSeek V4 JSON requests must disable the default thinking mode');
    assert.equal(deepseek.enable_thinking,undefined,'Use the documented DeepSeek parameter, not the Qwen extension');
    assert.equal(llm._internals.completionRequest({model:'DeepSeek-V4-Flash',jsonHint:false}).thinking,undefined,'Ordinary conversation remains unchanged');
    assert.equal(llm._internals.completionRequest({model:'unrelated-model',jsonHint:true}).thinking,undefined,'Do not send provider-specific parameters to unrelated models');
    console.log("llm JSON mode retry tests passed");
  } finally {
    global.fetch = originalFetch;
    Object.entries(originalEnv).forEach(([key, value]) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
