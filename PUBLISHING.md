# 发布流程（Prompt polish）

> 核对日期：2026-12-08。依据：DSH 官方文档「插件索引」页，以及本机已安装的 `dshmarket@1.70.2` 与其目录源的公开说明。
> 本文不随包发布（不在 `package.json` 的 `files` 里）。

## 一、上架方式（查证结论）

**DSH 没有「审核制官方商店」。** 官方文档明确：DSH 不内置任何索引源；「上架」= 把包发布到一个可安装的来源（npm 或公开 Git 仓库），再让某个**索引 JSON** 列出它，用户把该索引 URL 加进「插件 → 发现 → 索引源」即可看到并安装。

- 官方说明：<https://deepseek-harness.github.io/deepseek-harness/guide/plugin-market>
- 索引是一个 `format: 1` 的 JSON，可放在任意静态主机；图标可以是同目录文件或内联 `data:`（≤32 KiB）。
- 官方提供参考生成器 `apps/plugin-market-generator`，输入是一份纯文本清单（本目录的 `index.input.txt`），输出 `index.json` + `icons/`。
- 官方对 npm 包的要求：**不要 `private: true`**、未被弃用、声明了 `dsh.bundle`。
- DSH 会校验索引格式，但**不验证插件声明本身**（标题、作者、图标、来源都属于第三方内容）。

社区目录（可选，另一条曝光路径，非官方）：

- `awesome-dsh-plugin`：向 `awesome-dsh-plugin/awesome-dsh-plugin` 提 PR，新增 `data/plugins/<owner>__<repo>.yml` 一个文件。
- 给 GitHub 仓库加 `dsh-plugin` topic 会被部分聚合站自动抓取。

## 二、待确认（官方文档未覆盖，不要当成已知）

1. 是否存在官方的、需要人工审核的插件商店 —— 官方文档只描述索引机制，未提及审核入口；**按「没有」处理，但标为待确认**。
2. 审核周期 —— 官方索引无审核环节，不适用；社区目录 `awesome-dsh-plugin` 的 PR 审核时长未见公开承诺。
3. 索引的「发现」入口需要先开启实验性组合包「自定义插件索引」，是否对所有用户默认开启 —— 未核实。

## 三、当前差距

| 项 | 状态 | 说明 |
|---|---|---|
| `dsh.bundle.patch` | 已有 | `cordis.patch.yml` |
| `dsh.client` 前端声明 | 已有 | `platform: web`、`immediately` |
| 图标 | 已有 | `icon.svg`，481 B，`./icon` 导出 |
| 插件标题/简介 | 已有 | `locale/en.json`、`locale/zh.json` 的 `meta` |
| 运行时文件清单 | 已有 | `files` 覆盖 8 个文件，`npm pack` 实测 22.6 KB |
| `engines.dsh` | 已有（本次新增） | `>=0.2.2-rc.5`，即唯一验证过的版本 |
| `keywords` | 已有（本次新增） | 含 `dsh-plugin` |
| `private: true` | 已移除（本次） | 不移除则无法发布，官方生成器也会跳过 |
| **许可证** | **缺失** | 当前占位 `UNLICENSED`；公开发布需要你决定（社区惯例 MIT，但我不替你定） |
| **包名** | **需你提供** | 现为 `dsh-prompt-improver`，`@local` 不是你能发布的 scope；需要 npm 账号可用的 scope 或不带 scope 的名字 |
| **仓库地址 / 主页 / bugs** | **需你提供** | `repository`、`homepage`、`bugs`；索引卡片与插件页的「源代码」链接都读这里 |
| **作者** | **需你提供** | npm `author` 与索引 `author` 显示名 |
| **npm 账号 / 发布权限** | **需你提供** | 发布必须由你的账号完成 |
| **索引 JSON** | 待发布后生成 | 需要真实的 publishTimestamp 与版本号，不能提前编造 |

## 四、发布步骤

1. 决定包名、许可证、仓库地址，填进 `package.json` 的 `name`、`license`、`repository`、`homepage`、`bugs`、`author`。
2. `npm login`（你的账号），然后在本目录执行 `npm publish`。
3. 把 `index.input.txt` 里的占位名换成发布用的包名。
4. 用本目录自带的生成器产出索引（不需要 DSH 源码仓库）：
   ```sh
   node tools/build-index.mjs --title "我的插件" --out site
   node tools/build-index.mjs --out site --check   # 发布前再校验一次
   ```
   它会读 `package.json`、`locale/*.json`、`icon.svg`，向 npm registry 取所有已发布版本与发布时间，产出 `site/index.json` + `site/icons/`。官方参考生成器（`apps/plugin-market-generator`）也能用 `index.input.txt` 做同样的事。
5. 把 `site/` 发布到任意 https 静态主机。
6. 在 DSH 打开「插件 → 发现 → 添加索引源」，填入第 4 步产出的 URL，确认卡片与安装来源。
7. （可选）向 `awesome-dsh-plugin` 提 PR 收录。
