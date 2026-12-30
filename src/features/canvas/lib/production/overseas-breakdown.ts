import type { ScriptBreakdown } from "./types";

/** Long English prompts per asset: keep batches small so the JSON is not cut off. */
export const OVERSEAS_EPISODES_PER_PASS = 2;

/** Maps the overseas asset skill onto the production studio's breakdown JSON. */
export function overseasBreakdownPrompt(input: { script: string; known: ScriptBreakdown }) {
    const known = {
        characters: input.known.characters.map(({ name, role, appearance, styling, voice }) => ({ name, role, appearance, styling, voice })),
        scenes: input.known.scenes.map(({ location, time }) => ({ location, time })),
        props: input.known.props.map(({ name }) => name),
    };
    const example: ScriptBreakdown = {
        characters: [
            {
                name: "剧本中的角色名",
                role: "剧中功能",
                appearance: "中文：目标市场；人种标签与子类型；判定理由；面部七项锁定；记忆点",
                styling: "中文：服装三件；风格库选项",
                voice: "青年男生，中低音，沉稳，语速偏慢；北美通用美音",
                imagePrompt: "",
                episodes: [1],
            },
        ],
        scenes: [
            {
                location: "剧本中的地点名",
                time: "日/夜/黄昏等",
                interior: "内/外",
                description: "中文：国家与城市；布景与材质",
                lighting: "中文：主光方向与光线",
                imagePrompt: "",
                episodes: [1],
            },
        ],
        props: [
            {
                name: "剧本中的道具名",
                type: "道具类型",
                description: "中文：材质；剧情功能；绑定角色",
                imagePrompt: "",
                episodes: [1],
            },
        ],
    };
    return `按上面的海外漫剧资产拆解技能拆解本批剧本。制作台只接收 JSON，以下输出约定优先于技能里的交付格式：

- 不生成 xlsx，不单独输出分析单和落实清单。先在内部完成分析，再把结论压进对应字段。
- 目标市场从剧本的地点、人名和语言判断；判断不出时按北美处理，并在 appearance 里注明。已有条目时沿用同一市场和风格。
- name / location 沿用剧本原名，方便后续分镜匹配。核心角色、配角、有戏份的临时角色都放进 characters，在 role 里注明。同一角色只输出一条，取主要分期的造型。
- 场景按「地点 + 时段」分行；同一地点的日戏和夜戏都要写清 time。制作端会为每个地点生成日/夜两版设定图。
- 出图提示词由制作台按中文设定图模板生成，不要把 imagePrompt 写成给图像模型的英文长提示。角色必须是横屏 16:9 四视图定妆（一张脸部细节图加三个全身三视图），纯白背景；场景必须是横屏 16:9 无人物全景空镜；道具必须是横屏 16:9 单件居中、纯色背景。
- appearance / styling / description / lighting 用中文写清外观，制作台会拼进设定图提示词。imagePrompt 留空字符串即可。
- voice 写四段结论，后面用「；」接口音。无台词角色的 voice 留空字符串。
- 收录标准按技能执行。本批新条目的外貌和音色要与已知角色错开。
- 已知条目再次出现时，只需输出 name（场景为 location 和 time）和 episodes。

已知条目：${JSON.stringify(known)}

只输出 JSON，不要 Markdown 代码块或说明，结构如下：
${JSON.stringify(example)}

【剧本】
${input.script}`;
}
