# netdisk-library

网盘资源库的搜索、转存与整理 skill。

- 搜夸克分享（PanSou）和磁力/种子（torrent-search-api）
- 按 infohash 去重，按 tracker 秒级做种数排序
- 用夸克官方 `quarkclouddrive` skill 转存、回查
- 按库内命名规则整理入库，无用文件移入 `影视库_待清理`

## 一键安装

```bash
npx --yes github:Sh-Fang/netdisk-library
```

安装脚本会：

1. 复制到已存在的 agent skills 目录（优先 `~/.claude/skills`）
2. 安装 `scripts/` 下的 Node 依赖
3. 检查夸克官方 skill，没有则询问是否从夸克官方地址安装

常用选项：

| 选项 | 作用 |
|---|---|
| `--dir <目录>` | 安装到指定目录 |
| `--yes` | 不询问，自动安装夸克官方 skill |
| `--no-quark` | 跳过夸克官方 skill |
| `--force` | 目标已存在时强制覆盖 |

## 手动安装

```bash
npm install
```

Python 3.9+；夸克官方 skill 需已安装并登录。

## 使用

见 `SKILL.md`。磁力搜索单独调用：

```bash
node scripts/torrent_search.js --kw "关键词" --limit 20
```

## 目录

- `SKILL.md`：流程入口
- `references/`：搜索、转存、整理细则
- `scripts/`：PanSou 搜索、链接预检、磁力搜索与做种探测
