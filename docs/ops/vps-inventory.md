# VPS 盤點與 H-01 操作收據

狀態：空白模板，待 YUI／PM 填寫。此檔沒有 VPS 帳戶的實際盤點值。

來源：[H-01 runbook](runbook-H01-vps-prep.md)。YUI 貼回 VPS 指令結果，PM 更新此檔；PM 執行 Hostinger MCP 的操作也填在此處。每次驗證記時間，不把推估填成實測。不存 token、SSH 私鑰、密語、root 密碼或 `.env`。

## 基本資料

| 欄位 | 實際值／結果 | 資料來源與查詢時間 |
|---|---|---|
| 操作者／盤點日期 | 待填 | 待填 |
| hPanel VPS 識別與狀態 | 待填 | 官方 MCP／hPanel |
| 方案、CPU／RAM／磁碟規格 | 待填 | 官方 MCP／hPanel；不是目前用量 |
| 公網 IPv4 | 待填 | 官方 MCP／hPanel |
| OS 範本名稱 | 待填 | 官方 MCP／hPanel；與 VPS 內 OS 版本分列 |
| VPS 內 OS、CPU 架構與核心數 | 待 YUI 執行 | runbook §2.1 |
| 實際 SSH port／來源限制 | 待填 | 新連線與現有規則 |
| 公鑰限定新登入 | 未執行 | 只記 publickey 成功／錯誤與時間，不貼 debug 全文 |
| Docker Client／Server／API | 未執行 | runbook §2.2 |
| Compose plugin 版本 | 未執行 | runbook §2.2 |
| RAM total／available | 未執行 | runbook §2.3 |
| 檔案系統 Avail／Use% | 未執行 | runbook §2.3 |
| UFW 狀態、預設 policy | 未執行 | runbook §2.3 |
| Hostinger firewall group／是否 active／是否共用 | 待填 | 官方 MCP／hPanel |
| 現有快照 ID、建立與到期時間 | 待查詢 | 只查詢，未建立／刪除／還原 |
| nekonode.cloud nameservers | 待查詢 | DNS 與官方 MCP／hPanel |
| hub 現有 DNS 記錄 | 待查詢 | 官方 MCP／hPanel；寫入前核對 |

## 既有服務與入口占用

保留所有容器，包括停止的容器；不要列可能含秘密的啟動 Command。

| 服務／容器名稱 | image／狀態 | host 監聽位址與 port | 用途／維護者 | H-02 是否衝突 |
|---|---|---|---|---|
| 待填 | 待填 | 待填 | 待確認 | 待判斷 |

## 指令輸出，逐組貼回

每一組記「執行時間 UTC、執行位置 Mac 或 VPS、原命令、原輸出、exit code」。命令缺少或權限不足也貼原錯誤；有遮蔽時註明欄位。

```text
[OS／CPU／SSH port]
時間／位置：
命令：
輸出：
exit code：

[docker version／docker compose version／docker ps -a]
時間／位置：
命令：
輸出：
exit code：

[ss -tlnp／free -h／df -h／ufw status]
時間／位置：
命令：
輸出：
exit code：

[DNS：dig +short hub.nekonode.cloud，完整 A 查詢，其他 resolver，AAAA]
時間／位置：
命令：
輸出：
exit code：

[HTTP：curl -I http://hub.nekonode.cloud，限時版本]
時間／位置：
命令：
輸出：
exit code：
```

## Hostinger 查詢與寫入收據

查詢值可填在上表；DNS 與 firewall 保留去秘密的寫入回應與再次讀取的結果。沒有執行就明寫「未執行」，不把授權當完成。

| 操作 | 寫入前現況 | 執行者／時間 | MCP 回應或 hPanel 收據 | 再查詢驗證／實際 dig 輸出 |
|---|---|---|---|---|
| 新增 hub A，TTL 300，指向本表 VPS IPv4 | 待查詢是否已有同名記錄 | 未執行 | 待填 | 待填 |
| 只新增缺少的 TCP 22／80／443 accept 規則 | 待查詢既有規則、group 共用與服務影響 | 未執行 | 待填 | 待填；新 SSH 連線待 YUI 驗 |

## 未解決事項與交接

| 問題／原錯誤 | 影響 | 建議處理選項 | 負責人／期限 | 是否阻擋 H-02 |
|---|---|---|---|---|
| 待填 | 待填 | 待填 | 待填 | 待判斷 |

H-01 實際驗收：未執行。PM 確認日期：待填。H-02 可開始：待 PM 核對。

## PM 透過 Hostinger MCP 的盤點與操作（2026-11-17）

| 項目 | 結果 |
|---|---|
| VPS | id 2079497，KVM 2，2 vCPU／8192 MB／100 GB，running，`srv2079497.hstgr.cloud`，建立 2026-10-20 |
| OS 範本 | Ubuntu 26.04 LTS（範本名，即時版本待 SSH 盤點） |
| IPv4／IPv6 | 31.97.108.187／2a02:4780:59:d3a5::1 |
| Hostinger 防火牆 | `firewall_group_id: null`：**沒有啟用任何 Hostinger 防火牆**（入站目前不受 hPanel 防火牆限制） |
| DNS nameserver | hermes／artemis.dns-parking.com（Hostinger 託管） |
| 既有 DNS（未改動） | `@` A 76.76.21.21（Vercel）、`www` CNAME Vercel、`@` TXT google-site-verification、**`office` A 31.97.108.187（指向同一台 VPS）** |
| **既有服務** | 外部探測：`http://office.nekonode.cloud` → `308`，`Server: Caddy`；`https://office…` → HTTP/2 501。**VPS 上已有一個 Caddy 占用 80／443**。22 埠可連 |

### 寫入操作

| 時間 | 操作 | MCP 回應 | 驗證 |
|---|---|---|---|
| 2026-11-17 | `dns_records_validate` 再 `dns_records_update`（overwrite=false）新增 `hub` A 31.97.108.187 TTL 300 | `Request accepted` ×2 | 重新列出 DNS：既有 4 筆仍在、多一筆 hub；`dig +short A hub.nekonode.cloud`（預設／1.1.1.1／8.8.8.8）皆回 `31.97.108.187` ✅ |
| — | 防火牆：**未建立、未啟用** | — | 理由：目前沒有防火牆；新建只放 22/80/443 的防火牆並啟用，會擋掉 office 服務可能用到的其他 port。等 SSH 盤點 `ss -tlnp` 列出全部監聽 port 後，再由 YUI 決定 |

### 對 H-02 的影響

- `office.nekonode.cloud` 是 YUI 自己的另一個服務（YUI 2026-11-17 確認），**不可中斷**。
- 80／443 已被既有 Caddy 使用 → 走 runbook §3「已占用」分支：**優先讓既有 Caddy 加一個 `hub.nekonode.cloud` 站點**（反向代理到 mail-a），而不是再起第二個 Caddy。需要先知道既有 Caddy 是 Docker 還是系統服務、設定檔在哪、office 是什麼服務。

## YUI SSH 盤點（2026-11-17，YUI 執行，PM 整理）

- SSH：`root@31.97.108.187`，金鑰 `id_ed25519`（有 passphrase）登入成功 ✅。登入訊息顯示 **System restart required**、44 個更新（5 個安全性）。
- OS：Ubuntu 26.04.1 LTS，x86_64，kernel 7.0.0-34。
- Docker：Server 29.9.1，Compose v5.6.0；**目前沒有任何容器**。
- **Caddy：系統服務（`/usr/bin/caddy`，systemd active）**，`/etc/caddy/Caddyfile`（59 bytes，office 用）＋備份 `Caddyfile.pre-office-20261022`；admin API 127.0.0.1:2019。
- 對外監聽只有：22（sshd）、80／443（caddy）。其他服務都只綁 127.0.0.1 或 Tailscale（100.94.222.86）：VNC 5901／websockify 6080、chrome 9222、agy、python3 8421、6768／41533（MainThread）、monarx-agent（Hostinger 安全掃描）。
- UFW：**active**，只允許 22／80／443（v4＋v6）→ 主機防火牆已到位，**不需要再建 Hostinger 防火牆**。
- 資源：RAM 7.7 GiB，used 1.6 GiB，available 6.1 GiB；swap 4 GiB；磁碟 96 GB 用 21 GB（22%）。

### PM 判讀 → H-02 設計調整

1. **沿用既有系統 Caddy**，不另起 Caddy 容器：hub 站點寫成獨立檔，在 Caddyfile 加一行 `import`，`caddy validate` 後 `systemctl reload caddy`（graceful，office 不中斷）；改前先備份 Caddyfile。偏離 SDS「Caddy v2.11.9 容器」→ 版本以 VPS 上 `caddy version` 為準。
2. mail-a 容器**只綁 127.0.0.1**（Docker 發布 port 會繞過 UFW），或不發布、改由 Caddy 透過 127.0.0.1 連線。
3. 記憶體：MVP 約 1.9 GB 可行；但既有桌面／瀏覽器／agy 已占 1.6 GiB，S3 五組（約 7 GB 預算）在這台**放不下**，S3 前要重新規劃。
4. 待重開機：建議 YUI 自選時段 reboot（會短暫中斷 office）；不排進 H-02。

## H-02 實機部署紀錄（2026-11-17，YUI 執行，PM 核對）

| 步驟 | 結果 |
|---|---|
| Caddy | 系統服務 2.6.2，`User=caddy`，`ExecReload=caddy reload --force`（graceful） |
| 程式包 | master `dd33133` 的 deploy／ops／client（git archive，不含秘密） |
| init-secrets | private 700；mac.env／mail-a.env／windows.env 600 |
| mail-a | 固定 digest image pull，healthy，只綁 `127.0.0.1:8765`；loopback health 200 |
| backend 外露檢查（Mac） | `curl http://31.97.108.187:8765/...` exit 28（逾時）✅ 未外露 |
| Caddyfile | 備份到 `/var/lib/neighbor-hub/backups/`，office 原文保留，末尾加 `import /etc/caddy/hub.caddy`；`caddy validate` = 0 |
| reload 後 | `office_before=200` → `office_after=200` ✅；`https://hub.nekonode.cloud/health/liveness` 無 token = **401**（公共 TLS 驗證通過）✅ |
| bootstrap | BlueLake（mac）、RedStone（windows）、**HubClock canonical name = SandyThrush**；registration 存 VPS 私密目錄 |
| TC-01（實機） | `PASS TC-01: 20 unauthorized requests returned 401 (9 paths GET, MCP POST)` ✅ |
| 真 MCP＋TC-11（實機） | `PASS MCP initialize + send/read + durable cursor; TC-11 E-RCPT and unchanged delivery tail` ✅；TC-05 checkpoint message ID 1，sha256 `9b18b4dd…bf04d` |
| TC-05（實機） | StartedAt `01:04:03Z` → `01:32:22Z`（確實重啟），READY；`PASS TC-05: original message ID and sha256 unchanged after operator restart` ✅ |
| TC-10（實機） | `ops/revoke --device windows`：validated＋reloaded、舊 Windows 憑證被拒、其他裝置正常；Mail StartedAt 不變（01:32:22Z）、Caddy MainPID 不變（1708426）；Mac 端 `PASS TC-10: next request in SAME Windows MCP session is 401; Mac remains usable` ✅ |
| Windows 重新核發 | `ops/issue --device windows`：新憑證可用、舊憑證仍拒；Mac 取回新 windows.env 後真 MCP send/read PASS（message ID 2）；`office_after=200` ✅ |
| HubClock（實機） | node:24-alpine 固定 digest；hubclock 容器 healthy；log 2 次 `"ev":"tick"`；第二實例 `"ev":"standby"`（another HubClock writer holds the lock）✅。exit code 行未出現在貼回的輸出中，以 standby 訊息為準 |

## H-06 實機備份上線（2026-11-17，PM 透過 YUI 已解鎖的 ssh-agent 執行）

| 步驟 | 結果 |
|---|---|
| VPS 安裝 sqlite3 | 3.46.1 |
| 首次備份 | `hub-backup-20261117-014951Z.tar.gz`（600），DB integrity ok，DB SHA256 `a67f7e67…3193`，HubClock 狀態已含 |
| 每日排程 | `hub-backup.timer` enabled，下次 03:17 UTC |
| 還原演練 | 還原到 /root 下暫存目錄（不碰正式資料）：RESTORE_SUCCEEDED，DB SHA256 與備份一致、integrity ok、訊息數 2＝正式 2、私密檔 600；暫存目錄已刪 |
| Mac 每週加密拉回 | `age` 金鑰只在 Mac（`~/.config/hub-backup/key.txt` 600；公鑰 `recipient.txt`）；拉回並加密成功，解密後 SHA256 與 VPS 備份一致（`ae0d80d7…b155`）；沒有留下未加密副本 |
| launchd 每週日 04:00 | 已安裝並用 kickstart 實測成功（exit 0） |
| PM 修正 | runbook 誤把含私鑰的 key.txt 當 recipient（age 會拒絕）→ 改用 recipient.txt；plist 範本指向別的資料夾、沒帶參數、沒有 PATH → 已修成 `__REPO__`／`__HOME__` 範本並補 PATH |
| **限制** | 每週拉回需要 SSH 金鑰在 ssh-agent 裡。目前是 YUI 手動 `ssh-add`，**Mac 重開機或登出後就沒了**，週日的排程會失敗，直到再 `ssh-add` 一次（待 YUI 決定是否存進鑰匙圈） |
