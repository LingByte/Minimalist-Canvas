import type {
    BreakdownCharacter,
    BreakdownProp,
    BreakdownScene,
    EditAspect,
    ProductionAsset,
    ProductionShot,
    ScriptBreakdown,
} from "./types";

export const DEFAULT_ASSET_RATIO = '16:9'
export const ASSET_RATIOS = ['1:1', '3:4', '4:3', '9:16', '16:9'] as const
export type AssetRatio = (typeof ASSET_RATIOS)[number]

export function normalizeAssetRatio(ratio?: string): AssetRatio {
  return (ASSET_RATIOS as readonly string[]).includes(ratio || '') ? (ratio as AssetRatio) : DEFAULT_ASSET_RATIO
}

export function assetRatioPhrase(ratio?: string): string {
  const value = normalizeAssetRatio(ratio)
  if (value === '1:1') return '方形1:1'
  if (value === '3:4') return '竖屏3:4'
  if (value === '4:3') return '横屏4:3'
  if (value === '9:16') return '竖屏9:16'
  return '横屏16:9'
}

export const CHARACTER_SHEET_SHOT =
  '四视图定妆（一张脸部细节图加三个全身三视图）'

const ASSET_RATIO_SEP = String.raw`\s*[:：xX×/]\s*`
const ASSET_RATIO_NUM = String.raw`(?:1${ASSET_RATIO_SEP}1|3${ASSET_RATIO_SEP}4|4${ASSET_RATIO_SEP}3|9${ASSET_RATIO_SEP}16|16${ASSET_RATIO_SEP}9)`
const ASSET_RATIO_COMPACT = String.raw`(?:竖屏|横屏)\s*(?:916|169|43|34)|方形\s*11`

function assetRatioMentionPattern(): RegExp {
  return new RegExp(
    String.raw`(?:(?:竖屏|横屏|方形|竖版|横版)\s*)?${ASSET_RATIO_NUM}|${ASSET_RATIO_COMPACT}`,
    'g'
  )
}

/** Rewrite ratio mentions in a sheet prompt onto the chosen asset ratio. */
export function lockPromptRatio(prompt: string, ratio?: string): string {
  if (!prompt) return prompt
  return prompt.replaceAll(assetRatioMentionPattern(), assetRatioPhrase(ratio))
}

export function characterVisualRules(): string {
  return `横屏16:9${CHARACTER_SHEET_SHOT}，纯白背景，正视镜头，自然站立双手自然垂落不持道具，无截断，面部柔光均匀无阴影无痣，表情自然放松，高颜值高气质有记忆点，不要国徽国旗党徽等公职/国家符号`
}

export function sceneVisualRules(plate: 'day' | 'night'): string {
  if (plate === 'night') {
    return '横屏16:9全景空镜，正常视角，电影级布光，夜间灯光与阴影，色调统一，实拍电影质感，无人物，保持与日版同一空间结构与陈设，小物件勿抢构图，去除国徽党徽等公职标志'
  }
  return '横屏16:9全景空镜，正常视角，电影级布光，白天自然光，色调统一，实拍电影质感，无人物，小物件勿抢构图，去除国徽党徽等公职标志'
}

const CHARACTER_VISUAL_RULES = characterVisualRules()
const SCENE_VISUAL_RULES = sceneVisualRules('day')
const SCENE_NIGHT_VISUAL_RULES = sceneVisualRules('night')

export const DEFAULT_STYLE =
  '电影级写实画面，注重光影氛围与细节，质感逼真。4K超高清，画面丝滑流畅'

/** Default storyboard unit length (Seedance / SD2.5). */
export const CLIP_DURATION_SECONDS = 30
/** Minimax / Hailuo storyboard unit length. */
export const MINIMAX_CLIP_DURATION_SECONDS = 15
/** @deprecated Use CLIP_DURATION_SECONDS; kept so older UI selects still resolve. */
export const SHOT_DURATIONS = [CLIP_DURATION_SECONDS]

/** True for Minimax video models (not Minimax chat `minimax-m*`). */
export function isMinimaxVideoModel(model: string): boolean {
  const value = model.trim().toLowerCase()
  if (!value) return false
  if (/minimax-m\d/.test(value)) return false
  return (
    value.includes('minimax') ||
    value.includes('hailuo') ||
    /(?:^|[/_\-.\s])(?:t2v|i2v|s2v)-01(?:$|[/_\-.\s])/.test(value)
  )
}

/** Clip length submitted for storyboard video generation for this model. */
export function productionClipSeconds(model: string): number {
  return isMinimaxVideoModel(model)
    ? MINIMAX_CLIP_DURATION_SECONDS
    : CLIP_DURATION_SECONDS
}

const join = (...parts: (string | undefined)[]) =>
  parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join('，')

// Reference sheets keep a neutral background so the image works as a
// consistency reference for every later shot. Draw prompts stay on the
// Chinese sheet template even when an overseas skill also wrote imagePrompt.
export function characterPrompt(item: BreakdownCharacter, style: string) {
  return join(
    style,
    `角色设定图：${item.name}`,
    item.role,
    item.appearance,
    item.styling,
    CHARACTER_VISUAL_RULES,
    '无文字水印'
  )
}

function isNightSceneTime(time: string | undefined) {
  return /夜|晚上|夜里|夜晚|凌晨|午夜|night|evening|dusk/i.test(time || '')
}

export function scenePrompt(item: BreakdownScene, style: string) {
  return join(
    style,
    `场景设定图：${item.location}`,
    item.interior,
    item.time,
    item.description,
    item.lighting,
    isNightSceneTime(item.time) ? SCENE_NIGHT_VISUAL_RULES : SCENE_VISUAL_RULES,
    '无文字水印'
  )
}

export function propPrompt(item: BreakdownProp, style: string) {
  return join(
    style,
    `道具设定图：${item.name}`,
    item.description,
    '横屏16:9单件物品居中，纯色背景，无文字'
  )
}

/**
 * Planner must emit script-style bodies that fill the video prompt template,
 * NOT "0-3秒全景俯拍…" cinematic beat sheets. Final assembly replaces names → 图N.
 */
export function storyboardSystemPrompt(clipSeconds = CLIP_DURATION_SECONDS) {
  const seconds = Math.max(1, Math.round(clipSeconds))
  return `你是 SD2.5 / Seedance / Minimax 短剧分镜导演。把剧本拆成可直接填进「视频提示词模板」的视频编号。
规则：
1. 只输出 JSON 数组，不要解释或 Markdown。
2. 每个元素字段：
   - scene：场次头，格式必须是「编号 日/夜 内/外 场景名」，例如「37-1 日 内 周家餐厅」或「1-1 夜 内 狭小出租屋」。编号必须写成「当前集数-本集场次序号」：正在拆第 60 集时必须写 60-1、60-2，禁止写成 1-1。场景名必须能对应给定场景资产名。
   - characters：本段出场人物名数组（用资产名）。
   - prompt：本段正文，严格按「可表演剧本」写法，禁止时间轴分镜（禁止「0-3秒」「特写推近：」这类写法）。
     · 有台词行：人物名（括号里写可见动作+语气）：{完整原句台词}/
     · 无台词动作行：人物名+可见动作描述/
     · 每行末尾必须有「/」；台词必须包在半角 {} 里，一字不改、一句不漏、不合并。
     · 只写看得见的动作、站位、道具互动与表情，不写心理独白，不用文学比喻。
     · 一段 prompt 要能撑满约 ${seconds} 秒表演量（对话+动作），但不要写秒数。
   - duration：必须是 ${seconds}。
3. 每个编号固定 ${seconds} 秒、同一场景内拍完；不要把两个地点塞进同一编号。
4. characters / prompt 里的人名必须优先使用给定资产名。
5. 不要输出 speaker、subtitle 等多余字段；台词只写在 prompt 的 {} 里。
6. 字段名必须是英文 key。输出示例：
[{"scene":"37-1 日 内 周家餐厅","characters":["周承安","周曼宁","许棠"],"prompt":"周承安（把欠款页朝妹妹推近，认真地）：{这儿就能说。你欠的，自己还。}/\\n周曼宁（手掌拍在桌上，尖声）：{你老婆这么计较，你还帮她！}/\\n周承安（站稳在许棠身侧，沉声）：{要回自己的钱，没什么丢人的。}/\\n许棠（将手机握回，清晰地）：{这笔，谁来付？别再找你哥。}/\\n周曼宁猛地站起，椅子撞上墙。/\\n许棠坐在原处，手握着自己的手机。/","duration":${seconds}}]`
}

/** @deprecated Prefer storyboardSystemPrompt(clipSeconds). */
export const STORYBOARD_SYSTEM = storyboardSystemPrompt(CLIP_DURATION_SECONDS)

/** JSON contract appended when a storyboard skill supplies the rules. */
export function storyboardBoundOutput(clipSeconds = CLIP_DURATION_SECONDS) {
  const seconds = Math.max(1, Math.round(clipSeconds))
  return `本步骤不要先出大纲，不要等待确认，不要输出五列表格。按已绑定分镜技能的时长、台词和镜头规则，直接输出 JSON 数组，不要 Markdown。
每个视频编号恰好 ${seconds} 秒。字段：
- scene：场次头，「编号 日/夜 内/外 场景名」。编号必须是「当前集数-本集场次序号」，第 60 集写 60-1，禁止写成 1-1。场景名对应给定场景资产
- characters：出场人物名数组，用资产名
- prompt：可表演剧本体。有台词行：人物名（可见动作+语气）：{完整原句台词}/ ；无台词行：人物名+可见动作/
  每行末尾有「/」，台词放在半角 {} 里，不改字、不合并。不要写「0-3秒」「特写推近：」这类时间轴。
- duration：必须是 ${seconds}
只输出 JSON 数组。`
}

export function storyboardPrompt(params: {
  episode: number
  text: string
  assets: ProductionAsset[]
  maxShots: number
  clipSeconds?: number
}) {
  const seconds = Math.max(
    1,
    Math.round(params.clipSeconds ?? CLIP_DURATION_SECONDS)
  )
  const names = (kind: ProductionAsset['kind']) =>
    params.assets
      .filter((asset) => asset.kind === kind)
      .map((asset) => asset.name)
      .join('、') || '无'
  const characterVoices = params.assets
    .filter((asset) => asset.kind === 'character' && asset.voice?.trim())
    .map((asset) => `${asset.name}（${asset.voice!.trim()}）`)
    .join('；')
  const voiceBlock = characterVoices
    ? `人物音色：${characterVoices}
有音色的角色，括号里的语气要贴合该音色（沉稳/急促/低沉等），不要把所有人写成同一种说话方式。`
    : ''
  return `人物资产：${names('character')}
场景资产：${names('scene')}
${voiceBlock}

请把第 ${params.episode} 集拆成不超过 ${params.maxShots} 个视频编号。
每个 scene 的编号必须以 ${params.episode}- 开头，例如「${params.episode}-1 日 外 场景名」。禁止沿用 1-1 这种别集编号。
每个编号固定 ${seconds} 秒；prompt 必须是「人物（动作/语气）：{台词}/」剧本体，禁止「0-3秒全景俯拍」这类时间轴描写：

${params.text}`
}

/** Project-wide rules prepended to every video prompt; editable per project. */
export const DEFAULT_VIDEO_RULES = `原生无字幕短视频，无信息条，无字幕条，不要生成字幕。保留音效，禁止出现BGM。丰富镜头语言，避免过多硬切。五官清晰、面部稳定、不扭曲、不变形、人体结构正常。
人物情绪按剧本里写的来：写了什么表情就做什么表情，写了什么语气就用什么语气，写了什么动作就做什么动作，不过度表演，不自行加戏，自然真实。
下面大括号 {} 里的每一句都是台词，必须由对应人物完整说出来，一句不许少、不许改字、不许合并。
格式约定：剧本里每一行末尾的「/」只是句子分隔标记，画面里绝对不能出现斜杠、数字或任何文字；画面里不得出现任何汉字、榜文、签文、书信、匾牌。
场景处理：这一批只在一个场景里拍，不得切到别的场景，不得让两个场景混在一个镜头里。
指代规则：正文里的「图N（真名）」只用于对齐第 N 张参考图的脸型、五官、发型、服装、环境，同一个人在所有镜头保持同一张脸；括号里的真名才是角色身份。口播禁令：严禁把「图1」「图2」「图N」「图一」等参考编号念出声；称呼、台词、旁白一律只用真名（如林昊），「图N」不是台词、不是人名。正文里未绑图的其他角色名按人设稳定呈现，不要和图N 上的人搞混；没点名、没编号的群众一律生成为全新陌生面孔。人物肤色、妆容、年龄感全程锚定参考图：情绪只用表情、眼神和肢体动作表现，不得用脸色发白、发青、面无血色、惨白高光来表现情绪。
语言：有标注人物音色时严格按该角色音色说台词（音高、语速、气质一致）；未标注音色的角色使用标准普通话，不带浓重方言口音。
人物脸来源：主要人物一律以参考图为唯一依据，禁止模仿任何现实明星、公众人物或已有影视剧人物的长相。`

export function videoFrameSize(
  aspect: EditAspect,
  resolution?: string
): { pixels: string; label: string } {
  const hd = resolution === '1080p'
  if (aspect === '9:16') {
    return hd
      ? { pixels: '1080x1920', label: '1080×1920' }
      : { pixels: '720x1280', label: '720×1280' }
  }
  return hd
    ? { pixels: '1920x1080', label: '1920×1080' }
    : { pixels: '1280x720', label: '1280×720' }
}

function aspectRule(aspect: EditAspect, resolution?: string): string {
  const frame = videoFrameSize(aspect, resolution).label
  if (aspect === '16:9') {
    return `画面比例：16:9 横屏，${frame} 构图，本项目所有镜头一律 16:9。严禁竖屏、严禁 1:1、严禁上下或左右加黑边。`
  }
  return `画面比例：9:16 竖屏，${frame} 构图，本项目所有镜头一律 9:16。严禁横屏、严禁 1:1、严禁上下或左右加黑边。构图按竖屏安排，人物不要贴边，头顶留出空间。`
}

function resolvedVariantUrl(
  variant: Pick<NonNullable<ProductionAsset['variants']>[number], 'imageUrl' | 'adoptedImageUrl' | 'candidates'>
) {
  const adopted = variant.adoptedImageUrl?.trim()
  if (adopted) return adopted
  const selected = variant.imageUrl?.trim()
  if (selected) return selected
  const first = variant.candidates?.find((url) => url?.trim())
  return first?.trim() ?? ''
}

/** Prefer adopted image, then selected imageUrl, then any day/night or outfit plate. */
export function resolvedAssetImageUrl(
  asset: Pick<ProductionAsset, 'imageUrl' | 'adoptedImageUrl' | 'candidates' | 'variants' | 'selectedVariantId'>
): string {
  const variants = asset.variants
  if (variants?.length) {
    const selected = variants.find((item) => item.id === asset.selectedVariantId) ?? variants[0]
    const fromSelected = selected ? resolvedVariantUrl(selected) : ''
    if (fromSelected) return fromSelected
    for (const variant of variants) {
      const url = resolvedVariantUrl(variant)
      if (url) return url
    }
  }
  const adopted = asset.adoptedImageUrl?.trim()
  if (adopted) return adopted
  const selected = asset.imageUrl?.trim()
  if (selected) return selected
  const first = asset.candidates?.find((url) => url?.trim())
  return first?.trim() ?? ''
}

/** Location token from「37-1 日 内 周家餐厅」/「01 1-1 夜 内 餐厅」headers. */
function sceneLocationToken(scene: string): string {
  const text = scene.replace(/\/+$/, '').trim()
  // Optional episode prefix: "01 1-1 夜 内 …" (later episodes often use this).
  const matched = text.match(
    /^(?:\d+\s+)?(\d+(?:\s*[-－]\s*\d+)?)\s+(日|夜)\s+(内|外)\s+(.+?)\s*$/
  )
  if (matched?.[4]) return matched[4].trim()
  const already = text.match(
    /^(?:\d+\s+)?(\d+(?:\s*[-－]\s*\d+)?)\s+(.+?)\s*[-－]\s*(日|夜)\s*[-－]\s*(内|外)\s*$/
  )
  if (already?.[2]) return already[2].trim()
  return text
}

/** Exact name first; then longest mutual substring (≥2 chars) for planner drift. */
function matchCharacterAsset(
  name: string,
  byName: Map<string, ProductionAsset>,
  drawn: ProductionAsset[]
): ProductionAsset | undefined {
  const exact = byName.get(name)
  if (exact) return exact
  const nameLen = [...name].length
  let best: ProductionAsset | undefined
  let bestLen = 0
  for (const asset of drawn) {
    if (asset.kind !== 'character') continue
    const assetName = asset.name.trim()
    if (!assetName) continue
    const assetLen = [...assetName].length
    if (Math.min(nameLen, assetLen) < 2) continue
    if (name.includes(assetName) || assetName.includes(name)) {
      if (assetLen > bestLen) {
        best = asset
        bestLen = assetLen
      }
    }
  }
  return best
}

function sceneAssetMatches(sceneText: string, assetName: string): boolean {
  const name = assetName.trim()
  if (!name) return false
  if (sceneText.includes(name)) return true
  for (const scene of sceneText.split(/\n+/)) {
    const location = sceneLocationToken(scene)
    if (!location) continue
    if (location === name || location.includes(name) || name.includes(location)) {
      return true
    }
  }
  return false
}

/** Resolve persisted bind ids; skip missing / unnamed assets, keep plates not yet drawn.
 * `null` = fall back to auto-derive (unset field, empty list, or nothing resolvable).
 * Aligns with the autofill worker so a stuck `[]` from a failed generate does not
 * blank later-episode thumbnails forever. */
function referencesFromSavedIds(
  shots: ProductionShot[],
  assets: ProductionAsset[]
): ProductionAsset[] | null {
  // Any shot without an explicit list → fall back to auto-derive for the call.
  if (shots.some((shot) => shot.referenceAssetIds === undefined)) {
    return null
  }
  const ids = shots
    .flatMap((shot) => shot.referenceAssetIds ?? [])
    .map((id) => id.trim())
    .filter(Boolean)
  if (ids.length === 0) return null
  const byId = new Map(assets.map((asset) => [asset.id, asset]))
  const seen = new Set<string>()
  const out: ProductionAsset[] = []
  for (const id of ids) {
    if (seen.has(id)) continue
    seen.add(id)
    const asset = byId.get(id)
    if (!asset || !asset.name?.trim()) continue
    out.push(asset)
  }
  // Stale / unbound ids → derive again (same as Go autofill).
  if (out.length === 0) return null
  return out
}

function deriveShotReferences(
  shots: ProductionShot[],
  assets: ProductionAsset[]
) {
  const sceneText = shots.map((shot) => shot.scene).join('\n')
  const explicitCharacters = shots.flatMap((shot) =>
    [...shot.characters, shot.speaker ?? ''].map((name) => name.trim()).filter(Boolean)
  )
  const hasExplicitCast = explicitCharacters.length > 0
  const characters = new Set(explicitCharacters)
  const props = new Set(
    shots.flatMap((shot) => (shot.props ?? []).map((name) => name.trim()).filter(Boolean))
  )
  const body = shots.map((shot) => shot.prompt).join('\n')
  // Only scrape speaker names from lines when the user has not bound a cast —
  // otherwise body.includes / line parsing pulls in extras.
  if (!hasExplicitCast) {
    for (const line of body.split('\n')) {
      const match = line
        .trim()
        .match(/^([^（(：:\n]{1,20}?)(?:[（(：:]|$)/)
      const name = match?.[1]?.trim()
      if (name) characters.add(name)
    }
  }
  const named = assets.filter((asset) => asset.name?.trim())
  const byName = new Map(
    named.filter((asset) => asset.kind === 'character').map((asset) => [asset.name, asset])
  )
  const orderedCharacters: ProductionAsset[] = []
  const usedCharacterIds = new Set<string>()
  for (const name of characters) {
    const asset = matchCharacterAsset(name, byName, named)
    if (!asset || usedCharacterIds.has(asset.id)) continue
    usedCharacterIds.add(asset.id)
    orderedCharacters.push(asset)
  }
  if (!hasExplicitCast) {
    for (const asset of named) {
      if (asset.kind !== 'character' || usedCharacterIds.has(asset.id)) continue
      if (body.includes(asset.name)) {
        usedCharacterIds.add(asset.id)
        orderedCharacters.push(asset)
      }
    }
  }
  return [
    ...named.filter(
      (asset) => asset.kind === 'scene' && sceneAssetMatches(sceneText, asset.name)
    ),
    ...orderedCharacters,
    ...named.filter(
      (asset) =>
        asset.kind === 'prop' &&
        (props.has(asset.name) || (!hasExplicitCast && body.includes(asset.name)))
    ),
  ]
}

/**
 * Named assets bound to these shots, including plates that have not been drawn yet.
 * Prefer each shot's saved `referenceAssetIds` so failed → retry keeps the
 * same binding; append later auto-derived matches so old image-only snapshots
 * still pick up assets that were created before their sheets.
 */
export function shotReferences(
  shots: ProductionShot[],
  assets: ProductionAsset[]
) {
  const derived = deriveShotReferences(shots, assets)
  const saved = referencesFromSavedIds(shots, assets)
  if (saved === null) return derived
  if (shots.every((shot) => shot.referenceManual)) return saved
  const seen = new Set(saved.map((asset) => asset.id))
  return [...saved, ...derived.filter((asset) => !seen.has(asset.id))]
}

/** Bound assets that currently have a usable plate, in 图1..图N send order. */
export function shotImageReferences(
  shots: ProductionShot[],
  assets: ProductionAsset[]
) {
  return shotReferences(shots, assets).filter((asset) => Boolean(resolvedAssetImageUrl(asset)))
}

/** Snapshot currently bound asset ids for a shot (empty when nothing is bound). */
export function snapshotShotReferenceIds(
  shot: ProductionShot,
  assets: ProductionAsset[]
): string[] {
  // Avoid recursion through saved ids when recomputing after a cast edit.
  const unbound: ProductionShot = { ...shot, referenceAssetIds: undefined }
  return shotReferences([unbound], assets).map((asset) => asset.id)
}

/** Turn「37-1 日 内 图1」into template header「37-1 图1 - 日 - 内/」. */
export function formatTemplateSceneHeader(citedScene: string) {
  const text = citedScene.replace(/\/+$/, '').trim()
  const matched = text.match(
    /^(\d+(?:\s*[-－]\s*\d+)?)\s+(日|夜)\s+(内|外)\s+(图\d+)\s*$/
  )
  if (matched) {
    const code = matched[1].replace(/\s*[-－]\s*/, '-')
    return `${code} ${matched[4]} - ${matched[2]} - ${matched[3]}/`
  }
  const already = text.match(
    /^(\d+(?:\s*[-－]\s*\d+)?)\s+(图\d+)\s*[-－]\s*(日|夜)\s*[-－]\s*(内|外)\s*$/
  )
  if (already) {
    const code = already[1].replace(/\s*[-－]\s*/, '-')
    return `${code} ${already[2]} - ${already[3]} - ${already[4]}/`
  }
  return `${text}/`
}

/**
 * Fill the video-prompt template:
 * 生成真人短剧 + 风格/规则/比例/背景/未绑图/声线/图N清单 + 场次头 + 剧本体。
 */
export function segmentVideoPrompt(params: {
  shots: ProductionShot[]
  references: ProductionAsset[]
  assets: ProductionAsset[]
  style: string
  rules: string
  background: string
  aspect: EditAspect
  resolution?: string
}) {
  const { shots } = params
  const references = params.references.filter((asset) => Boolean(resolvedAssetImageUrl(asset)))
  const labels = references.map((asset, index) => ({
    name: asset.name,
    // Keep the real name in parentheses so models don't speak「图1」as a person name.
    label: `图${index + 1}（${asset.name}）`,
    figure: `图${index + 1}`,
  }))
  const tokens = [...labels].sort((a, b) => b.name.length - a.name.length)
  // Placeholder pass avoids shorter names rematching inside「图N（真名）」.
  const cite = (text: string) => {
    let result = text
    const placeholders = tokens.map((_, index) => `\u0000REF${index}\u0000`)
    tokens.forEach((item, index) => {
      result = result.split(item.name).join(placeholders[index])
    })
    tokens.forEach((item, index) => {
      result = result.split(placeholders[index]).join(item.label)
    })
    return result
  }

  const namesFromPrompt = shots.flatMap((shot) =>
    shot.prompt
      .split('\n')
      .map((line) => {
        const match = line
          .trim()
          .match(/^([^（(：:\n]{1,20}?)(?:[（(：:]|$)/)
        return match?.[1]?.trim() ?? ''
      })
      .filter(Boolean)
  )
  const castNames = [
    ...new Set(
      shots
        .flatMap((shot) => [...shot.characters, shot.speaker ?? ''])
        .concat(namesFromPrompt)
        .filter(Boolean)
    ),
  ]
  const castByName = new Map<string, ProductionAsset>()
  for (const asset of [...params.assets, ...references]) {
    if (asset.kind === 'character' && castNames.includes(asset.name)) {
      castByName.set(asset.name, asset)
    }
  }
  const castAssets = [...castByName.values()]
  const unbound = castNames
    .filter((name) => !labels.some((item) => item.name === name))
    .map((name) => {
      const asset = castAssets.find((item) => item.name === name)
      return asset?.prompt.trim() ? `${name}——${asset.prompt.trim()}` : name
    })
  const propNames = [
    ...new Set(
      shots.flatMap((shot) => shot.props ?? []).map((name) => name.trim()).filter(Boolean)
    ),
  ]
  const unboundProps = propNames
    .filter((name) => !labels.some((item) => item.name === name))
    .map((name) => {
      const asset = params.assets.find(
        (item) => item.kind === 'prop' && item.name === name
      )
      return asset?.prompt.trim() ? `${name}——${asset.prompt.trim()}` : name
    })
  // Bound props still contribute their intro text so the model keeps material
  // cues even when a reference sheet image is attached.
  const boundPropIntros = propNames
    .filter((name) => labels.some((item) => item.name === name))
    .map((name) => {
      const asset = params.assets.find(
        (item) => item.kind === 'prop' && item.name === name
      )
      const intro = asset?.prompt.trim()
      return intro ? `${cite(name)}——${intro}` : ''
    })
    .filter(Boolean)
  const voices = castAssets
    .filter((asset) => asset.voice?.trim())
    .map((asset) => `${cite(asset.name)}（${asset.voice?.trim()}）`)
  const voiceLine =
    voices.length > 0
      ? `人物音色（必须按角色固定，勿统一成同一种嗓音）：${voices.join('；')}；`
      : ''

  const referenceList = references.map(
    (asset, index) => `图${index + 1}：${asset.name}`
  )

  const boundCharacterCount = labels.filter((item) =>
    references.some(
      (asset, index) =>
        `图${index + 1}` === item.figure && asset.kind === 'character'
    )
  ).length

  const extrasLine = [
    '一次性角色与道具：未绑参考图的配角与道具，一律按本故事背景的常规装扮与器型呈现',
    unbound.length
      ? `本段未绑图角色：${unbound.join('；')}`
      : `本段未绑图角色：无（${boundCharacterCount || castNames.length} 位出场人物均有定妆图）`,
    unboundProps.length
      ? `本段未绑图道具：${unboundProps.join('；')}`
      : propNames.length
        ? `本段未绑图道具：无（${propNames.length} 件出场道具均有参考图）`
        : '本段未绑图道具：无',
    boundPropIntros.length
      ? `本段道具引入：${boundPropIntros.join('；')}`
      : '',
    '不入镜或一闪而过的群众按常规路人形象生成，不抢主体、不看镜头',
  ]
    .filter(Boolean)
    .join('；')

  const body = shots
    .map((shot) => {
      const header = formatTemplateSceneHeader(cite(shot.scene || '本场'))
      const script = cite(shot.prompt.trim())
      // Legacy rows may still store cinematic beats + separate subtitle.
      const looksLikeBeatSheet = /\d+\s*[-–—]\s*\d+\s*秒/.test(script)
      if (looksLikeBeatSheet && shot.subtitle.trim()) {
        const speaker = shot.speaker?.trim()
          ? cite(shot.speaker.trim())
          : '画外音'
        return [
          header,
          `${script}/`,
          `${speaker}：{${shot.subtitle.trim()}}/`,
        ].join('\n')
      }
      const normalized = script
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => (line.endsWith('/') ? line : `${line}/`))
        .join('\n')
      return [header, normalized].filter(Boolean).join('\n')
    })
    .join('\n\n')

  return [
    `生成真人短剧。视频风格：${params.style}`,
    params.rules.trim(),
    aspectRule(params.aspect, params.resolution),
    params.background.trim()
      ? `故事背景：${params.background.trim()}`
      : '',
    extrasLine,
    voiceLine,
    referenceList.length > 0 ? referenceList.join('；') : '',
    body,
  ]
    .filter(Boolean)
    .join('\n\n')
}

export const SCREENWRITER_SYSTEM =
    "你是短剧制片统筹与编剧助手。严格按用户要求输出，优先可执行的制作清单与可拍摄正文。";

export function breakdownPrompt(input: {
    script: string;
    known: Pick<ScriptBreakdown, "characters" | "scenes" | "props">;
}) {
    const knownNames = {
        characters: input.known.characters.map((item) => item.name),
        scenes: input.known.scenes.map((item) => `${item.location}｜${item.time}`),
        props: input.known.props.map((item) => item.name),
    };
    const example: ScriptBreakdown = {
        characters: [
            {
                name: "角色全名",
                role: "主角/配角/龙套",
                appearance: "年龄感、性别、五官、体型与气质，纯外观、静态、可直接用于生成定妆图",
                styling: "发型、服装款式与颜色、妆面、配饰、随身物品",
                voice: "性别、年龄感、音色、语速与口音",
                episodes: [1, 2],
                outfits: [
                    { label: "服装A", styling: "造型A", evidence: "剧本依据", episodes: [1] },
                    { label: "服装B", styling: "造型B", evidence: "剧本依据", episodes: [5] },
                ],
            },
        ],
        scenes: [
            {
                location: "具体场所名称",
                time: "日/夜/黄昏等",
                interior: "内/外",
                description: "空间、陈设、年代质感、关键视觉元素，纯背景不含人物",
                lighting: "光源、色调、明暗与氛围",
                episodes: [1],
            },
        ],
        props: [
            {
                name: "道具名",
                type: "文件/信物/交通/饰品/工具等",
                description: "只写物品自身外观：材质、颜色、形状、大小、新旧",
                episodes: [1],
            },
        ],
    };
    return `你是制片统筹，请把剧本拆解为制作端可直接使用的清单。

【收录原则】
- 不设人物/场景数量上限；符合标准的角色与场景都应收录。
- 角色别名合并为同一人；不提取「众人」等群体。
- 已知条目已由系统保留：本批输出「本批新发现」以及「本批再次出现的已知条目」（同名合并 episodes）。

【角色】appearance 只写稳定相貌体型气质，styling 写默认服装配饰；禁止点名明星；不要国徽国旗党徽。
换装 outfits：仅当服装变化同时满足「必要、明显、文中明确提及」三项时，才输出恰好 2 条 outfits。情绪变化、微调配饰不要拆套；不确定时不要输出 outfits。每条须带 evidence 与 episodes。
【场景】按「地点 + 时段」区分；同一地点若有日/夜戏都写清 time；制作端会为每地点生成日/夜两版设定图。description / lighting 写清空间与光线，纯背景不含人物。
【道具】宁缺毋滥，只提取推动剧情且需要特写或反复出现的关键道具；description 只写外观。

【输出】
- episodes 填写出现集号
- 已知条目：${JSON.stringify(knownNames)}
- 只输出 JSON，不要 Markdown 代码块或说明，结构如下：
${JSON.stringify(example)}

【剧本】
${input.script}`;
}
