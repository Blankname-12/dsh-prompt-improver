# 发布流程（Prompt polish / 提示词优化）

> **状态：已暂停。** 目前的分发方式是开源托管在 GitHub，不推进 npm 发布、索引生成与社区目录 PR。本文仅作为已查证的信息留档。

> 最后核对：2026-12-08。依据：DSH 官方文档「插件索引」页，以及本机已安装的 `dshmarket@1.70.2` 与其目录源的公开说明。
> 本文不随包发布（不在 `package.json` 的 `files` 里）。

## 一、上架方式（查证结论）

**DSH 没有「审核制官方商店」。** 官方文档明确：DSH 不内置任何索引源；「上架」= 把包发布到一个可安装的来源（npm 或公开 Git 仓库），再让某个**索引 JSON** 列出它，用户把该索引 URL 加进「插件 → 发现 → 索引源」即可看到并安装。

- 官方说明：<https://deepseek-harness.github.io/deepseek-harness/guide/plugin-market>
- 索引是 `format: 1` 的 JSON，可放在任意静态主机；图标可同目录或内联 `data:`（≤32 KiB）。
- 官方对 npm 包的要求：**不要 `private: true`**、未被弃用、声明了 `dsh.bundle`。
- DSH 校验索引格式，但**不验证**插件声明本身。

社区目录（可选曝光，非官方）：向 `awesome-dsh-plugin/awesome-dsh-plugin` 提 PR，新增 `data/plugins/<owner>__<repo>.yml`；或给仓库加 `dsh-plugin` GitHub topic。

## 二、已定事项

| 项 | 取值 | 说明 |
|---|---|---|
| npm 包名 | `dsh-prompt-improver` | npm 包名只允许小写 ASCII，不能是「提示词优化」。展示名仍是「提示词优化 / Prompt polish」（见 `locale/*.json` 的 `meta.title`）。该名在 npm 上未被占用；`dsh-prompt-polish` 等候选已被占。**发布后不可改名**，要换趁现在 |
| 许可证 | MIT | `LICENSE` 已生成，版权行 `Copyright (c) 2026 blankname`。MIT 是社区惯例（本机其他 DSH 插件也都是 MIT）。如果要「零条件」，可换 Unlicense/CC0，一行改动 |
| 作者 | blankname | `package.json` 的 `author` |
| 版本 | 1.0.0 | |
| 仓库 | 本地已初始化并提交 | 首个提交 `876655c`，13 个文件；远端尚未创建 |

## 三、当前阻塞（需要你做）

1. **npm 未登录。** `npm whoami` 返回 `ENEEDAUTH`。发布必须用你的账号，我无法代你登录（需要密码/2FA）。
   ```sh
   npm login
   npm whoami        # 确认已登录
   ```
2. **GitHub 仓库未创建。** 本机没有安装 `gh` CLI，也没有你的 GitHub 凭据。你可以：
   ```sh
   git remote add origin https://github.com/<你的账号>/dsh-prompt-improver.git
   git push -u origin master
   ```
   建好后把 URL 告诉我，我补进 `package.json` 的 `repository` / `homepage` / `bugs`，再提交一次。

## 四、登录之后我来做

1. `npm publish`（发布 `dsh-prompt-improver@1.0.0`）
2. `node tools/build-index.mjs --title "我的插件" --out site` 生成索引
3. `node tools/build-index.mjs --out site --check` 校验
4. 把 `site/` 的内容交给你上传到任意 https 静态主机

## 五、上传索引之后

1. DSH 里打开「插件 → 发现 → 添加索引源」，填索引 URL
2. 确认卡片标题、图标、来源（npm、版本号）正确
3. 点安装，确认能装上

## 六、待确认（官方文档未覆盖）

1. 是否存在官方的、需要人工审核的插件商店 —— 官方文档只描述索引机制，未提及审核入口；**按「没有」处理，但标为待确认**。
2. 社区目录 `awesome-dsh-plugin` 的 PR 审核时长 —— 未见公开承诺。
3. 「发现」实验组合包是否对所有用户默认开启 —— 未核实。
