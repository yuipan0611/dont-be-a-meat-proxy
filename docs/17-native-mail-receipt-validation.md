# 真實 Mail 回執驗證（第三輪）

本輪承接 `066f49ce90aed9facea13fafc00fc41ac2961452`，只補驗收案例與執行證據，不改 production code、授權或投遞策略。

## 排除本機依賴阻礙

本機查無 Mail binary，也無 docker/podman/skopeo/cargo。沒有修改全域設定或安裝服務。使用 deploy/compose.yaml 已鎖定的公開 amd64 image manifest：

- Manifest `sha256:49a3c779f509bdacbc4edd21db193c3105438f627e8b00ed5590766a32ede0e1`，下載原始 JSON 並驗證 SHA-256 相同。
- Config `sha256:153106c45492f590182fac6bfdb91fa7f3960b0661bc504d1a87dccb0df35293` 的 history 指出第三層 COPY `/usr/local/bin/mcp-agent-mail`；版本為 0.3.40，revision 為 `7d94ecf55dfa6a1ca157ee5ad7cf4dbfb1dd5b4d`。
- 僅下載該層 `sha256:4345ebe754ed6eac89fd061d96f18523662857e04cec19ee8a8a942bfea96e89`（50,982,456 bytes），核對 digest 後，僅讀取 tar 中指定 regular file，不使用 extractall，不執行 image 的 shell history。
- Binary 放在本隔離 clone 的 `.hub-local/bin/mcp-agent-mail`（gitignored），SHA-256 `34b840cd8374afc5442813280bbd77d8220c5a2c16c2f88e6f39fe93a426bbd2`，`--version` 實際回 `mcp-agent-mail 0.3.40`。

這是 Linux image 中的 binary 在本機直接執行，**不是完整容器／VPS 驗收**。也不是早期 Mac portable build 的 a58b6d7 source 或 checksum。所有存取均為公開 registry pull；沒有使用 production 憑證。測試 helper 產生隨機測試 token、暫存 SQLite/archive，僅綁 127.0.0.1，沿用既有 fail-closed 身分設定。

## 新增驗收

1. `mail-client.integration.test.mjs`：真實送出 presented control，收件者讀回原文與作者／topic／收件者；同 key 重送返回相同 message ID 與 replay=true；不會產生 choice/approve。
2. `hub-hook.integration.test.mjs`：真實 hook 子程序 send → read → presented，從 HubClock Mail inbox 讀取該控制紀錄，驗證 root_mail_id、作者、topic 與沒有 approval choice。

上述案例起初因 binary 缺少而 skip，未計為通過。取得 binary 後才執行真實驗收。格式錯誤、queued 回執與 thread 不符仍由第二輪 mock fault-injection 測試覆蓋；不假稱真 server 在本輪回過這些錯誤資料。

## 重跑指令

本機 binary 已就位時，helper 會自動找到 `.hub-local/bin/mcp-agent-mail`；其他環境以 MAIL_BIN 指向已驗證的同版 binary。

```sh
node --test client/test/mail-client.integration.test.mjs
node --test client/test/hub-hook.integration.test.mjs
npm run check:contracts --prefix client
node --test client/test/mail-client.test.mjs client/test/hub-hook.test.mjs client/test/handoff-contract.test.mjs web/test/*.test.mjs
```

hook suite 含雙方向各五次真實 15 秒輪詢，約數分鐘，不能為了顯示通過而縮短輪詢、替換成 fake 或略過。

## 整合規則

測試補齊不代表自動取得合併主分支的授權。前兩輪變更涉及保存／重送的投遞判定，依新版目標仍保留在本機候選分支並回報；本輪不合併到主分支或獨立整合分支。不動手機 checkout，不推送或部署。

## 最終結果

- Mail suite：9 pass／0 fail／0 skip（約 6 秒）。
- Hook native suite：6 pass／0 fail／0 skip（約 314 秒）。TC-13 雙向共十次往返，15.80–29.03 秒，均低於 60 秒；沒有調整原輪詢間隔。
- 其他 client／web 回歸：145 pass／0 fail／0 skip。
- 合計：160 pass、0 fail、0 skip；strict TypeScript、負向型別測試、生成檔一致性與 git diff --check 通過。
- 執行環境 Node v24.22.3、Linux x86_64；沒有宣稱跑過 Windows、Node 22、完整容器／VPS 或手機實機。

第一、二輪文件中的「缺 native Mail binary／13 skip」是當時結果；本輪已補齊該驗證缺口。測試使用真實 Mail native process，不是 mock server。此驗收不改變前兩輪投遞語意變更仍需保留待審的決定。

工作目錄外留存原始輸出：`dbmp-native-mail.txt`、`dbmp-native-hook.txt`、`dbmp-native-regression.txt`。累積 patch 以主分支基準 e344362 為起點，含前兩輪契約／控制回執及本輪驗收，不含下載 binary、registry token 或暫存測試資料。
