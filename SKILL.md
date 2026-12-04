---
name: netdisk-library
description: >-
  网盘资源库的搜索、转存与整理。找资源时先搜夸克分享（PanSou）和磁力/种子（torrent-search-api），
  去重后按 tracker 秒级做种数排序给出候选；用户选中后用夸克官方 skill 转存到「来自：分享」，
  回查确认后按库内命名规则整理入库，无用文件移到「影视库_待清理」。
  触发词：找资源、搜资源、找磁力、搜种子、帮我存到夸克、整理网盘资源、资源入库、netdisk library。
license: MIT
metadata:
  version: "0.2.0"
  repository: https://github.com/Sh-Fang/netdisk-library
---

# Netdisk Library

网盘资源库的入口：搜到候选 → 用户挑 → 转存 → 回查 → 整理入库。

## 前置条件

0. 首次安装直接运行 `npx --yes github:Sh-Fang/netdisk-library`，脚本会复制 skill、装依赖并引导安装夸克官方 skill。
1. 夸克官方 skill `quarkclouddrive` 已安装并登录。定位 CLI：

   ```bash
   python scripts/find_quark_cli.py --json
   ```

   返回 `ok: false` 时按官方流程安装，或让用户设置 `QUARK_SKILL_DIR`。后续命令里的 `<quark-cli>` 就是返回的 `cli`。
2. 磁力搜索依赖 Node 包，首次使用在 skill 根目录执行 `npm install`。
3. Python 3.9+。

## 第 1 步：搜索候选

按资源类型选源；可以两边都搜，合并后再去重。

**夸克分享**（影视、课程、文档等常见资源）

```bash
python scripts/pansou_search.py --kw "<关键词>" --limit 10 --json > <临时目录>/quark.json
python scripts/check_links.py --cli <quark-cli> --session-input "<用户原话>" --session-id "<会话 ID>" --input <临时目录>/quark.json --keep 5
```

- 关键词只取资源名，去掉书名号、引号、「帮我找」「存到夸克」以及年份、版本、清晰度等修饰词。
- 预检走官方 `share-detail` 的客态模式，只剔除明确失效（41004/41006/41007），拿不准的标 `unknown` 保留。**不要为预检换登录态**：客态信息已经够用，带账号批量请求反而容易触发风控。

**磁力/种子**

```bash
node scripts/torrent_search.js --kw "<关键词>" --limit 20 --json
```

- 默认站点：ThePirateBay、1337x、KickassTorrents、Limetorrents、Torrentz2、Torrent9、Eztv、Yts；用 `--providers` 指定。
- 按 infohash 去重；对 magnet 自带的 tracker 并发 announce，单条超时 3 秒。
- 排序：`valid` 在前按 seeders 降序；`unknown` 按站点 seeds 降序。
- `unknown` 只表示 tracker 没答复，不代表种子失效，不影响用户挑选。

## 第 2 步：给用户挑

表格列：序号、标题、大小、做种数（夸克分享写文件数和内容预览）、日期、来源、链接。一次最多 5–10 条。

没有用户明确选中就不转存。用户提过的年份、版本、清晰度用来标注最匹配的一条，推荐后等他点头。

## 第 3 步：获取

- **夸克分享**：用官方 `saveas` 转存，整包或 `--fid-list` 只存选中文件。用户没明确说目录时省略目录参数，默认落在「来自：分享」。
- **磁力/种子**：离线任务暂未接入（占位）。把磁力链接给用户，让他自己在夸克 App 或网页创建离线任务；不要调用非官方接口，也不要假装能代下。

调用官方 CLI 的公共规则（`--session-input` 逐字复制用户原话、`--session-id` 同一对话复用、`notice.text` 原样展示）见 `references/acquire.md`。

## 第 4 步：回查

夸克分享转存成功后，用官方 `search` 按文件名查一遍，确认文件进了网盘，再报告 `save_path`。

## 第 5 步：整理入库

- 读取网盘里的库内规则，例如 `影视库/00_命名规则.md`，按它的分类和命名格式执行；走 `quarkclouddrive` 的 file-organize 流程，先出 proposal 给用户确认，再 apply。
- 广告、落选版本、问题文件移到根目录 `影视库_待清理`，由用户手动删除。
- 没有规则的资源类别，先问用户放到哪里，不自行新建分类。

整理细节见 `references/organize.md`。

## 边界

- 不做种子存活判定，公网做种数只用于排序；不给 `dead` 这种结论。
- 不抓 cookie、不逆向夸克接口、不调用离线任务接口。
- 只转存用户有权保存的内容。
