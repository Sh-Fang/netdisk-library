# netdisk-library

网盘资源库的搜索、转存与整理 skill。

- 搜夸克分享（PanSou）和磁力/种子（torrent-search-api）
- 按 infohash 去重，按 tracker 秒级做种数排序
- 用夸克官方 `quarkclouddrive` skill 转存、回查
- 按库内命名规则整理入库，无用文件移入 `影视库_待清理`

## 安装

```bash
cd scripts && npm install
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
