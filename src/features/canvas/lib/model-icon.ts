/** Brand marks in public/icons/models (LobeHub Icons, MIT). First match wins. */
const RULES: Array<[string, RegExp]> = [
    ["nanobanana", /nano[\s_-]?banana|香蕉/],
    ["sora", /(^|[^a-z])sora/],
    ["dalle", /dall[\s_-]?e/],
    ["claude", /claude|anthropic|(^|[^a-z])(opus|sonnet|haiku)([^a-z]|$)/],
    ["gemini", /gemini|gemma|(^|[^a-z])veo|(^|[^a-z])imagen|google/],
    ["grok", /grok|(^|[^a-z])x-?ai([^a-z]|$)/],
    ["deepseek", /deepseek|深度求索/],
    ["zhipu", /glm|zhipu|cogview|cogvideo|智谱|清影/],
    ["happyhorse", /happy[\s_-]?horse|快乐马/],
    ["qwen", /qwen|qwq|qvq|tongyi|happy[\s_-]?wan|(^|[^a-z])wan[\s_.-]?x?\d|wanx|z[\s_-]?image|通义|千问|万相/],
    ["jimeng", /jimeng|即梦|dreamina/],
    ["doubao", /doubao|豆包/],
    ["bytedance", /seedance|seedream|seededit|seed[\s_-]?\d|bytedance|字节/],
    ["kling", /kling|可灵|kolors|可图/],
    ["hailuo", /hailuo|海螺/],
    ["minimax", /minimax|abab/],
    ["kimi", /kimi|moonshot|月之暗面/],
    ["midjourney", /midjourney|niji|(^|[^a-z])mj([^a-z]|$)/],
    ["flux", /flux|kontext|(^|[^a-z])bfl([^a-z]|$)/],
    ["stability", /stable[\s_-]?(diffusion|image|video|audio)|sdxl|sd3|stability/],
    ["meta", /llama/],
    ["mistral", /mistral|mixtral|codestral|pixtral|magistral|devstral/],
    ["hunyuan", /hunyuan|混元/],
    ["wenxin", /ernie|wenxin|文心/],
    ["vidu", /vidu/],
    ["runway", /runway|gen-?[34]a?([^0-9]|$)/],
    ["luma", /(^|[^a-z])luma/],
    ["pika", /(^|[^a-z])pika/],
    ["suno", /(^|[^a-z])suno/],
    ["elevenlabs", /eleven[\s_-]?(labs|v\d|multilingual|turbo|flash)/],
    ["ideogram", /ideogram/],
    ["recraft", /recraft/],
    ["pixverse", /pixverse|拍我/],
    ["stepfun", /stepfun|阶跃|(^|[^a-z])step-\d/],
    ["spark", /sparkdesk|generalv\d|星火|xunfei/],
    ["yi", /(^|[^a-z])yi-(large|lightning|medium|vision|spark|\d)/],
    ["fishaudio", /fish[\s_-]?(audio|speech)/],
    ["xiaomimimo", /(^|[^a-z])mimo([^a-z]|$)/],
    ["nvidia", /nvidia|nemotron/],
    ["lightricks", /(^|[^a-z])ltx/],
    ["tripo", /tripo/],
    ["meshy", /meshy/],
    ["topazlabs", /topaz/],
    ["openai", /gpt|openai|codex|whisper|tts-1|(^|[^a-z0-9])o[134](-(mini|pro|preview|high)|$)/],
];

const MONO = new Set(["openai", "grok", "happyhorse", "kimi", "midjourney", "flux", "runway", "pika", "suno", "elevenlabs", "ideogram", "recraft", "yi", "fishaudio", "xiaomimimo", "lightricks", "tripo", "topazlabs"]);

export const MODEL_ICON_NAMES = RULES.map(([name]) => name);

export function resolveModelIcon(model: string): { src: string; mono: boolean } | null {
    const value = model.toLowerCase().trim();
    if (!value) return null;
    // "vendor/model": the model part is more specific than the vendor prefix.
    const tail = value.slice(value.lastIndexOf("/") + 1);
    const hit = RULES.find(([, pattern]) => pattern.test(tail)) || RULES.find(([, pattern]) => pattern.test(value));
    return hit ? { src: `/icons/models/${hit[0]}.svg`, mono: MONO.has(hit[0]) } : null;
}
