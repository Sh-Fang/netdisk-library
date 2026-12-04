# 磁力/种子搜索与排序

## 命令

```bash
node scripts/torrent_search.js --kw "<关键词>" [--limit 20] [--providers a,b] \
  [--category All] [--timeout 3000] [--json] [--no-announce]
```

- `--providers` 逗号分隔，默认：`1337x,ThePirateBay,TorrentProject,KickassTorrents,Limetorrents,Torrentz2,Torrent9,Eztv,Yts`。
- `--timeout` 单条 tracker announce 的超时，默认 3000ms。
- `--no-announce` 只搜不探做种数，用于快速看结果。
- `--json` 输出结构化结果，进度日志走 stderr。

## 处理流程

1. 并行搜索各站点，单站 15 秒超时；某站失败只记日志，不影响其他站。
2. 取每条结果的 magnet；没有的直接从详情页抓。
3. 按 infohash 去重，合并来源（同一资源在多个站出现只留一条）。
4. 对 magnet 自带的 tracker 并发 announce，拿到 `seeders / leechers`。
5. 排序后输出。

## 状态含义

| status | 含义 | 排序位置 |
|---|---|---|
| `valid` | 至少一个 tracker 回复了做种数 | 前，按 seeders 降序 |
| `unknown` | tracker 没回复（无 tracker、超时、拒绝） | 后，按站点 seeds 降序 |

`unknown` **不等于失效**。公网没数据只说明 tracker 没答复，夸克服务端仍可能有缓存。因此：

- 不输出 `dead`，不做存活判定。
- 做种数只用于排序，不作为淘汰依据。

## 输出字段

`rank`、`title`、`size`、`seeders`、`leechers`、`status`、`site_seeds`、`time`、`sources`、`infohash`、`magnet`、`trackers`、`trackers_failed`。

## 已知限制

- 部分站点在某些网络环境下 DNS 或 TLS 不可达（如 `yts.mx` 解析失败），会显示为失败，不影响其他站点。
- tracker 多数已失效，单条磁力往往只有 1–2 个 tracker 能回复，属正常。
- 搜索结果里的 `site_seeds` 是站点页面显示值，只作 `unknown` 时的排序参考。
