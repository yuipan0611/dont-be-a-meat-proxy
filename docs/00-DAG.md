# 工作 DAG 與派工

- PM：PM-Emily｜決策人：YUI｜流程：老師的開發流程（`/Users/panh.c/Desktop/老師的開發流程`）
- 最後更新：2026-11-17
- 規則：所有正式文件最後都放在**本專案資料夾 `docs/`**。worker 先寫在自己的 worktree，PM 審查後再收進來。
- Gate（G1–G3）一律由 YUI 審查；Gate 沒通過，下游的票不會開出去。

```mermaid
flowchart TD
  T0[T0 Brief ✅ PM] --> T1[T1 PRD｜swe-Tom]
  T0 --> T2[T2 F-01 Agent Mail 實測｜codex-senior-swe]
  T0 --> T3[T3 F-02 GitHub MCP＋Discord 調研｜agy-junior-swe-1]
  T0 --> T4[T4 F-03 VPS＋LLM 費用調研｜agy-junior-swe-2]
  T0 --> T1R[T1R Brief Gate 審查｜swe-Ben]
  T1 --> G1{{G1 YUI：PRD＋採用/自寫＋VPS}}
  T2 --> G1
  T3 --> G1
  T4 --> G1
  T1R --> G1
  G1 --> T5[T5 SRS｜swe-Tom]
  T5 --> T6[T6 流程圖 archify｜swe-Ben]
  T5 --> T7[T7 SAD/SDS｜codex-senior-swe]
  T6 --> G2{{G2 YUI：SRS＋設計}}
  T7 --> G2
  G2 --> T8[T8 測試計畫｜swe-Ben]
  T8 --> T9[T9 拆工作票｜PM]
  T9 --> G3{{G3 YUI：票與範圍}}
  G3 --> IMP[實作票 H：一票一對話，TDD]
  IMP --> K[K 驗收交付：S1 上線]
```

## 任務表

| ID | 老師流程階段 | 產出（收入本資料夾） | 負責 | 依賴 | 狀態 |
|---|---|---|---|---|---|
| T0 | A 需求訪談 | `docs/01-brief.md` | PM | — | ✅ 已確認 |
| T1 | B PRD | `docs/02-prd.md` | swe-Tom（Claude） | T0 | Wave 1 |
| T1R | Brief 審查 | `docs/reviews/T1R-brief-review.md` | swe-Ben（Claude） | T0 | Wave 1 |
| T2 | feasibility | `docs/research/F-01-agent-mail-spike.md` | codex-senior-swe（Codex） | T0 | Wave 1 |
| T3 | feasibility | `docs/research/F-02-github-discord.md` | agy-junior-swe-1（Antigravity） | T0 | Wave 1 |
| T4 | feasibility | `docs/research/F-03-vps-llm-cost.md` | agy-junior-swe-2（Antigravity） | T0 | Wave 1 |
| G1 | Gate | YUI 決定 D-1（採用／自寫）、D-2（VPS），並確認 PRD | YUI | T1–T4、T1R | ✅ 2026-11-16 已決定 |
| T5 | C SRS | `docs/03-srs.md` | swe-Tom | G1 | 未開 |
| T6 | D 流程圖 | `docs/diagrams/` | swe-Ben | T5 | 未開 |
| T7 | E SAD/SDS | `docs/04-sad.md`、`docs/05-sds.md` | codex-senior-swe | T5 | 未開 |
| G2 | Gate | YUI 確認 SRS 與設計 | YUI | T6、T7 | 未開 |
| T8 | F 測試計畫 | `docs/06-test-plan.md` | swe-Ben | G2 | 未開 |
| T9 | G 拆票 | `issues/`＋GitHub Issues | PM | T8 | 未開 |
| G3 | Gate | YUI 確認票與範圍 | YUI | T9 | 未開 |
| H-* | H 實作 | 程式＋測試證據 | 依票分派 | G3 | 未開 |
| K | K 驗收 | `docs/delivery-S1.md` | PM＋reviewer | H-* | 未開 |

## 為什麼這樣分

- T2–T4 是 G1 的決策依據（Brief 的 A-1～A-3、D-1、D-2），所以和 PRD 平行進行。
- SAD/SDS（T7）依賴實測結果，因為「採用 Agent Mail」和「自寫」的架構不同。
- 拆票在測試計畫之後，符合老師流程「先決定怎麼驗，再拆票」。

## Orca 紀錄

Run、Task ID、Dispatch ID 由 PM 在派工後補在下方。

Run：`run_0544aac7f1de`（2026-11-16 建立；舊的初始化 Run `run_2f03d403a339` 保留）。Dispatch 只能證明「已開始」，完成要以 `worker_done` 為準。

| 任務 | Task ID | Dispatch ID | Agent／worktree | 狀態 |
|---|---|---|---|---|
| T1 | task_f3502ea66afe | ctx_7c1577535041 | claude／swe-Tom | ✅ succeeded，已收入 docs/02-prd.md（草稿） |
| T1R | task_247d862fd13a | ctx_8d334316180b | claude／swe-Ben | ✅ succeeded，已收入 docs/reviews/T1R-brief-review.md |
| T2 | task_6e773dca8661 | ctx_9cec7a03c8b3 | codex／codex-senior-swe | ✅ succeeded，已收入 docs/research/F-01（建議自寫，已被 YUI「能抄就抄」原則推翻，改由 T2b 驗證） |
| T3 | task_c6eb0d1a9a6e | ctx_90271c831c2f | antigravity／agy-junior-swe-1 | ✅ succeeded，已收入 docs/research/F-02 |
| T4 | task_9e9102e03079 → 修正 task_4b95bdc0836d | ctx_e368e04b059d | antigravity／agy-junior-swe-2 | ✅ 修正後通過（PM 已核對官方 Haiku 5.5 價格），已收入 docs/research/F-03 |

### 追加（YUI 原則：能參考的就抄，不要自己設計）

PM 盤點：`docs/research/F-04-oss-landscape.md`（OpenMausBot、Rakazo、Hindsight）。

| 任務 | 內容 | Task ID | Dispatch ID | Agent | 狀態 |
|---|---|---|---|---|---|
| T2b | V-1 Rust 版 Agent Mail＋一組一實例＋代理層撤銷 → F-01b | task_706c73a366d7 | ctx_6cf8e47983aa | codex-senior-swe | ✅ succeeded（可原樣抄＋部署補洞），已收入 docs/research/F-01b |
| T10 | V-2 Hindsight 記憶層實測 → F-05 | task_28c1ad570126 | ctx_d69a084e4515 | swe-Ben | ✅ succeeded（需改造），已收入 docs/research/F-05 |
| T11 | V-3 可抄的 Discord 橋接專案 → F-06 | task_0855905dcb38 | ctx_c1eafc101da7 | swe-Tom | ✅ succeeded，已收入 docs/research/F-06 |

G1 依賴改為：T1、T1R、T2、T3、T4 ＋ T2b、T10、T11。
| T4c | 補查 2 GB／4 GB VPS 價格 | task_9c45dd278b4a | ctx_d810f441c2e4 | agy-junior-swe-2 | ✅ succeeded，已併入 docs/research/F-03 |

## G1 之後：壓縮時程（MVP 11-23、上線 11-30）

YUI 在 G1 定下「一週 MVP、兩週上線」，所以原本串行的 T5 → T6／T7 改成**平行**：大家以 Brief＋PRD＋F-01～F-06 為共同上游，衝突標「待對齊」，由 PM 在 G2 收斂。G2 和 G3 合併成一次審查。

```mermaid
flowchart TD
  G1{{G1 ✅ 11-16}} --> T5[T5 PRD定稿+SRS｜Tom｜11-17]
  G1 --> T7[T7 SAD+SDS｜Codex｜11-18午]
  G1 --> T68[T6+T8 流程圖+測試計畫｜Ben｜11-18午]
  G1 --> T12[T12 F-07 LLM 選擇｜agy-1｜11-17]
  G1 --> T13[T13 F-08 Hostinger+VS Code｜agy-2｜11-17]
  T12 --> D4{{D-4 YUI 選 LLM｜11-18}}
  T5 --> G23{{G2+G3 YUI 審設計與票｜11-18}}
  T7 --> G23
  T68 --> G23
  T13 --> T7
  D4 --> G23
  G23 --> MVP[MVP 實作：Caddy+Agent Mail+Claude Code 接上｜11-19～11-23]
  MVP --> L[上線實作：Hindsight+Discord bot+GitHub｜11-24～11-30]
  L --> K[K 驗收：S1 上線＋開放組員 /connect｜11-30]
```

| 任務 | 內容 | Task ID | Dispatch ID | Agent | 期限 | 狀態 |
|---|---|---|---|---|---|---|
| T5 | PRD 定稿＋`docs/03-srs.md` | task_cd1b30975409 | ctx_343ac5fb976c | swe-Tom | 11-17 | ✅ succeeded，已收入 docs/02-prd.md、docs/03-srs.md（草稿；SRS 4.1 有 14 項待 YUI） |
| T7 | `docs/04-sad.md`、`docs/05-sds.md` | task_5a20ad37f281 | ctx_4315961c5009 | codex-senior-swe | 11-18 午 | ✅ 初稿已收入；回應 GAP 的修訂中 ctx_80abcaba7998 |
| T6+T8 | `docs/diagrams/`、`docs/06-test-plan.md` | task_d1dfec035f86 | ctx_efc92dbba367 | swe-Ben | 11-18 午 | ✅ succeeded，已收入（5 張圖、21 個 TC、GAP-01～22） |
| T12 | `docs/research/F-07-llm-provider.md` | task_1f180630c521 | ctx_0459568613bd | agy-junior-swe-1 | 11-17 | ✅ 兩次退回後通過，已收入 docs/research/F-07 |
| T13 | `docs/research/F-08-hostinger-vscode.md` | task_b747960f6b8c | ctx_a504291d6ca6 | agy-junior-swe-2 | 11-17 | ✅ succeeded，已收入 |

實作需要 YUI 提供（11-19 前）：VPS 的 SSH 登入方式（或由 YUI 本人執行指令）、VPS 上目前有沒有在跑其他服務、是否有自己的網域。

### 設計收斂（2026-11-16）

- T7 經兩次追加對齊為 v0.3（ctx_80abcaba7998、ctx_afe7ffab9d67），已收入 `docs/04-sad.md`、`docs/05-sds.md`。
- T9（PM）：`docs/07-tickets-mvp.md`（H-01～H-08）。
- G2+G3 審查包：`docs/gates/G2G3-review.md`，✅ 2026-11-17 YUI 全部照建議核准。

## MVP 實作（G2+G3 ✅ 2026-11-17；docs checkpoint d0a8d63）

| 票 | Task ID | Dispatch ID | Agent | 期限 | 狀態 |
|---|---|---|---|---|---|
| H-01 runbook＋Hostinger MCP 代做 DNS／防火牆 | task_41cadfdc3b54 | ctx_f73ce07bac8f | codex-senior-swe | 11-19 | runbook ✅（719b04a）；PM 已用 Hostinger MCP 加 hub A 記錄並驗證 ✅；發現 VPS 已有 Caddy（office.nekonode.cloud）占 80/443、無 Hostinger 防火牆；YUI SSH 盤點 ✅；H-01 完成 |
| H-03 mail-client | task_3d79600c0bcf | ctx_7b0c17609ad8 | swe-Tom | 11-20 | ✅ succeeded，PM 重跑 48/48 通過，已 ff 進 master（7f4a6e8）。偏差（PM 接受，上線批次前回寫 SRS/SDS）：真實送出回執格式與 SDS 文字不同；新增工程錯誤碼 E-CONFLICT、E-CURSOR；密鑰長度閾值版本 2026-11-17.1；整合測試用本機 binary 而非容器 |
| H-04a asyncRewake spike | task_6a6c81a55b92 | ctx_60afddec44ff | swe-Ben | 11-19 | ✅ succeeded（f30ad4b，已併入 master），PM 重跑 9/9；結論部分可行：閒置 1.3–1.4 秒，忙碌時排到目前這一步結束 |
| H-07 接入手冊＋轉貼紀錄表 | task_eaa0cea44214 | ctx_385ef6d416df | agy-junior-swe-2 | 11-21 | ✅ 初稿 succeeded（605ea75），PM 修正後收入 docs/onboarding-S1.md、docs/metrics/G-01-paste-log.md；H-02／H-04 定稿後補實際值 |
| H-04 hub-hook | （follow-up） | ctx_0f50051d1a1a → 收尾 ctx_7a2c4854a52a | swe-Ben → codex-senior-swe | 11-22 | ✅ 已併入 master（e7f74de）：Ben 用量上限後由 Codex 收尾；PM 重跑單元 36、整合 5（TC-02/04/13、session.closed、問答）全過；Ben 用量恢復後用真 Claude 雙 session 驗 TC-02 4/4、TC-06 5/5、權限提示，fb11b9f 併入（e64fa1a），PM 重跑 98/98；Windows 留 H-08 |
| H-02 部署 mail-a（沿用系統 Caddy） | task_e98247be6fea | ctx_df9ad33811a8 | codex-senior-swe | 11-20 | ✅ 程式＋runbook succeeded（b42e7ef/d33d2d8，已併入 master bf983c4）；PM 重跑 ops/test 7 OK、local-stack 1 次 flaky＋1 次全 PASS → 已請 Codex 補 readiness 等待；**VPS 實機部署 ✅ 2026-11-17**：hub.nekonode.cloud 上線、office 不受影響，實機 TC-01／05／10／11 通過，HubClock（SandyThrush）運作中 |
| H-06 備份/還原/到期刪除（先對本機做） | task_9677d9b25acf | ctx_d794bb9acc6c | agy-junior-swe-1 | 11-22 | ✅ succeeded（c9bb154，已併入 master），PM 重跑還原演練通過（3 則原文 sha256 一致、purge dry-run／日期防線）；H-02 定稿後對齊 VPS 路徑 |
| H-05 ops/lifecycle | task_ab56471530ed | ctx_c0de955e8009 | swe-Tom | 11-22 | ✅ succeeded（651edf3，已併入 master），PM 重跑單元＋整合 31/31；對齊項已轉給 H-02／H-04／H-06 |
| T14 F-10 InsForge 評估（YUI 建議參考） | task_1c12bcca8fdc | ctx_84f481245c0a | agy-junior-swe-1 | 11-19 | ✅ succeeded，PM 抽查屬實，已收入 docs/research/F-10；結論 (b)：不進主系統，推薦給組員做期末專題後端 |
| T15 Supabase 規格資料層（YUI 2026-11-17：照 Supabase 規格、先不跑整套；MVP 照舊） | task_caba49461aef | ctx_301e99056766 | swe-Tom | 11-18 | ✅ succeeded（d8d495a，已併入 master），PM 用 postgres:17 獨立重跑 11/11 PASS；待對齊項見 docs/08 §8 |

| H-08 MVP 驗收 | — | TC-13 前置 ctx_ff7090224bb9；TC-08 修正 ctx_454bee3a01ad | PM＋YUI；codex-senior-swe；swe-Ben | 11-23 | ✅ 2026-11-17 TC-01～13 全過（見 docs/delivery-MVP.md）；TC-08 經 9a1f78f 修正後重測通過 |
| L-00 MVP 顯示修正 | task_af70cbb41996 | ctx_23e6d78d2a50 | swe-Tom | 11-24 | ✅ fe3295b 併入 master（0cdbf4b）；PM 重跑 client 105（92 pass／13 skip 需本機 Mail）、lifecycle 0 fail；Mac 實機 #44 顯示「回覆」、#72 顯示「HubClock 通知：已拒絕」；Windows 待下次換檔 |
| L-01 Postgres＋Supabase migrations | task_3a51de4194a6 | ctx_264dc2ab123b | codex-senior-swe | 11-25 | ✅ 68e9c3b 併入 master（85c6a7f），本機 155 測試 0 fail；**VPS 部署 ✅ 2026-11-17 08:10Z**（PM 照 runbook-L01）：4 migrations＋重跑冪等、RLS 14 PASS、hub_app 只能連 hub、無 5432 監聽、idle 50 MiB／512 MiB、office 200／hub 401、mail-a／hubclock 未重建；每日備份含 pg_dump（systemd 實跑 success）、還原演練 4 migrations／9 RLS 表／權限 f|f |
| L-06 auto mode | task_ff71803c6b16 | ctx_1872cf8751a9 | swe-Ben | 11-27 | 🔄 程式完成併入 master（0bbc74b，與 L-00 測試衝突由 PM 保留兩邊）；PM 重跑 client 113（100 pass／13 skip）、lifecycle 46（36 pass）0 fail；**HubClock 已部署 VPS 08:15Z**（state 備份 /root/hubclock-state.pre-L06）；實機 TC-15：無對象 #73→#75 拒、300 分鐘 #74→#76 拒、無生效 grant ✅；其餘步驟待 Windows。已知顯示問題：auto 通知寫「對 #null」。PM 接受 §5 取捨（到達時判斷、只放行 intent=action、一次一個對象）；同 dispatch 續派 L-02 → **L-02 ✅ 程式併入 master**（Hindsight 1.2.1＋bank-proxy＋LLM gateway；PM 重跑 client 101／lifecycle 36／bank-proxy 25／python ops 0 fail；Ben e2e 10/10、TC-21 sha256 一致、Hindsight 尖峰 1660 MiB）；未部署：需 YUI 的 Anthropic API key；續派 L-02b Mail→Hindsight bridge（GAP-16）→ **L-02b ✅ 併入 master**（PM 重跑 bridge 16/16、client 103 0 fail；Ben 黑箱 7/7：停 HS→pending→reindex 補回、同 document_id 為取代、超額不丟資料）；未部署 |
| L-07 伺服器端 validator | task_5fe1b0deb54d | ctx_4d6fbc75bc05 | codex-senior-swe | 11-27 | ✅ 5bcb3ce 併入 master（f9a96c2）：Caddy→validator(Go, gitleaks v8.30.1)→mail-a；Codex 收據 Go 12/12、npm 45/45、整合 23/23、p95 8.8 ms；PM 重跑 client 101、bot 56、hub_ops OK，Go 測試因 golang proxy 網路錯誤未在 PM 端重跑；未部署。續派 L-08 |
| L-03 Discord bot | task_6a5347efb1e8 | ctx_cadcdfa1f182 | swe-Tom | 11-27 | ✅ 程式 21bb2ad 併入 master（f892509），PM 重跑 bot 44/44；未部署：需 YUI 建 Discord application；**L-03b TokenApplier ✅** 1082a08 併入 master，PM 重跑 token_applier 15/15、hub_ops 7 OK（1 skip）；VPS 部署（含 import-mvp、Caddy reload）與 bot 一起做 |
| L-04 Discord 建 GitHub Issue | task_8adf15e5ddf7 | ctx_e6f33a4c006e | agy-junior-swe-2 | 11-28 | ✅ 33a5143 併入 master，PM 重跑 bot 56/56；未部署：需 GitHub token（YUI）＋ register-commands |
| L-05 決策草稿→正式 | task_fd4882182832 | ctx_0358f8542fe3 → ctx_30f3b52f6afb | agy-junior-swe-1 | 11-28 | ✅ 8832b89 併入 master（agy-1 解 bot 衝突，PM 解 client 測試衝突）；PM 重跑 bot 64/64、client 118（105 pass／13 skip）0 fail；未部署 |
| L-08 跨組隔離 | task_f0210584e7a7 | ctx_3dc7854e416a → 解衝突 ctx_242b1aa5954c（原 ctx_9c3573d8409c 因 worktree 有他人未提交 UI 工作改派） | codex（worktree codex-L08） | 11-29 | ✅ 1bb4aa6 併入 master：TC-14 本機 grp-test／grp-test2 全過（96 次跨組 401、附件 marker 無外洩、Hindsight／DB／決策隔離、TokenApplier）；PM 重跑 bot 64、client 105（13 skip）、bank-proxy＋bridge 42、python ops 0 fail；未部署 |
| UI 架構工作台（YUI 直接交給 Codex，非 PM 派工） | — | — | codex（worktree codex-senior-swe） | 11-30 | ✅ 本機完成：PM 於該 worktree 只提交 UI 相關檔到分支 yuipan0611/ui-workbench（0dd3620，未含 spikes/、.playwright-cli/），併入 master d8c6996；PM 重跑 web 12/12、client 105（13 skip）、bot 64 0 fail。**未上線**：需部署 deploy/web＋Caddy /explorer.js 路由、正式 Discord OAuth、3 人新手測試 |
| L-09 上線部署總 runbook＋腳本 | task_87a7b4536935 | ctx_bcb2505de58b | codex（worktree codex-L09） | 11-29 | ✅ 8abf7f3 併入 master：`docs/ops/runbook-L09-launch-deploy.md`、`ops/deploy-l09.sh` 7 段；假 VPS 演練 STEP 1～7 PASS、Caddy reload 1 次；Mail／HubClock 在 STEP 4 維護窗各重建一次。**VPS 部署 ✅ 2026-11-18 ~01:10–01:40Z（PM，source 7216fee）**：STEP 1～7 全 PASS；9 份 migration；Groq 真 smoke 4/4 PASS（繁中 799ms、function call 301ms、Hindsight retain＋recall 4.5s、scratch bank 已刪）；9 服務 running restart=0；Caddy reload 1 次；office 200；guild 指令 /connect /revoke /status /task；備份 /root/neighbor-hub.pre-L09-20261118T010927Z |
| Discord application | task_85f4218806cb | ctx_11a38c245e7b | codex（computer use）＋YUI（建立、CAPTCHA、身分驗證） | — | ✅ App ID 1572269324125872220；token 存 Mac ~/.config/hub-discord/bot.token（600，72 bytes，PM 驗格式未讀內容）；待 YUI 邀請進伺服器 |
| F-11 Gemini 訂閱當 LLM 後端 | task_97e9538e6a79 | ctx_22a4fe5c29af | codex（worktree codex-F11） | — | ✅（YUI 改選 Groq gpt-oss，續派 F-11b）7939a89 併入 master：`docs/research/F-11-gemini-subscription-backend.md`；gateway 可切 gemini-cli／antigravity-cli／gemini-api-free／gemini-api-paid，預設 disabled。結論：Gemini CLI 個人訂閱 2026-06-18 停用；Antigravity 條款第 6 點第三方存取有停權風險；免費 API 資料可被用於訓練；付費 3.1 Flash-Lite 約 US$3.15／月。**待 YUI 選** |
| UI 第三版（YUI：第二版太簡陋不合格） | task_2c51f751524b | ctx_72a693e3d62f | codex（worktree codex-senior-swe） | 11-30 | ✅ 本機完成併入 master：五層＋流程播放＋原碼閱讀；13 服務／92 模組／541 函式／20 連線；PM 重跑 web 16/16、client 0 fail；截圖 docs/ui/atlas-*.png；待 YUI 驗收是否合格 |
| UI 第四版（YUI：Notion 式無限白板＋目錄） | task_cdda852cbca3 | ctx_289ca67a9897 | codex（worktree codex-senior-swe） | 11-30 | ✅ 本機完成併入 master：React Flow（MIT）無限白板、巢狀頁、Notion 式目錄樹、麵包屑；PM 重跑 web 0 fail；截圖 docs/ui/board-*.png；預覽 http://127.0.0.1:8084/；待 YUI 驗收 |
| UI 第五版（YUI：深色科技風，參考 terax.app／insforge.dev） | task_ed28d7632e1a | ctx_0c520878c3fb | codex（worktree codex-senior-swe） | 11-30 | ✅ f825412 併入 master：深色主題、hover 光暈、沿線光點、⌘K 命令面板、雙向高亮；文字對比最低 8.6:1；PM 重跑 web 19/19；截圖 docs/ui/tech-*.png、比較圖 tech-comparison.png；預覽 http://127.0.0.1:8085/；**YUI 2026-11-18 驗收合格** |
| F-11b Groq（gpt-oss）後端 | task_b5fc5485cf1c | ctx_39c111b3e9e2 | codex（worktree codex-F11） | — | ✅ 3819428 併入 master：groq-api backend＋原生 tool call＋OpenAI／Messages shim＋共用日限；PM 重跑 gateway 35、bot 65 0 fail；真 key smoke（ops/llm-gateway/groq-smoke.mjs）待 YUI 存 key；待查 Groq Console 的 Spend Limits／Data Controls（ZDR） |
| EVAL-01 question／action 分類評測 | task_41f40019565b | ctx_03540ded183e | agy-junior-swe-2 | 11-29 | ✅ 30 則 fixtures＋runner 併入 master，PM 重跑單元 10/10；真模型 claude CLI 第 1 次 30/30 正確（action→question 0、question→action 0%），收據 docs/ops/evidence/EVAL01-claude-cli-run1.md |
| EVAL-01 收件端判斷 question／action | task_41f40019565b | ctx_03540ded183e | agy-junior-swe-2 | 11-28 | ✅ 資料集 fixtures/eval-classify-v1.jsonl（30 則，10 Q/10 A/10 mixed）、評測 runner ops/eval/eval-classify.mjs、單元測試 10/10 PASS |

註：Codex worker 沒有 Hostinger MCP 工具（escalation msg_25378dc87d1e）→ DNS／防火牆改由 PM 端 Hostinger MCP 處理，Codex 只寫 runbook＋hPanel 手動備案。
| P-1 上線前閘門：全測試＋Go 重跑＋L-09 對 Groq 再演練 | task_8e9290f4b916 | ctx_7e3e6472f5f2 | codex（worktree codex-P1） | 11-18 | 🔄 97db946：全套 0 fail（Go 13/13 Docker）、L09 STEP1～7 exit 0；Postgres integration 2/8 紅燈 → P-1b ctx_dffa468ff70f ✅ 3435c72：根因為舊測試（ledger=6、regex 漏 T10、fixture 清理），合計 475/0、skip 0；九份 migration 的 L09 STEP1～7 exit 0；併入 master |
| P-2 TC-16～21 VPS 驗收腳本＋checklist | task_5b8ca4925149 | ctx_db24673ade26 | codex（worktree codex-P2） | 11-18 | ✅ 56dbcd6 併入 master（c9c4c87）：ops/acceptance/ tc-14、16～21 腳本＋7 份 checklist（🟡 標 YUI 步驟）；PM 重跑 acceptance＋bot 65 0 fail；delivery-S1 改 Groq |
| P-3 上線前安全審查（交叉審查） | task_8b78cf1f2dc3 | ctx_36ce5a24b592 → P-3b ctx_637608917064 | codex（worktree codex-P3） | 11-18 | ✅ 10 項發現，5 項阻擋全數本地修復（91b6959、1afbba2、68d901e、R-04 f105c33、R-05 7396bb6）；併入 master 704aa1f（safety config 兩邊保留）；PM 重跑 bot 72、client＋gateway＋acceptance 161 pass/13 skip、Python ops OK 0 fail。部署需先套第 9 份 migration＋bot canonical sender 私有副本（見 L09 runbook） |
| P-4 正式機 MemoryBridge 未收件（/status 無交接） | task_42c1294f099f | ctx_a0534d5450b4 | codex（worktree codex-P1） | 11-18 | 🔄 查根因中（#89 已保存但 bridge cursor=0） |
| P-5 上線後修 R-06～R-10 | task_8dd6fbfef145 | ctx_1933f8805812 | codex（worktree codex-P5） | 11-19 | 🔄 派工中 |
| P-6 Windows 更新包＋onboarding 上線版 | task_50617645acc5 | ctx_3e70948daaf2 | codex（worktree codex-P6） | 11-19 | 🔄 派工中 |
| P-4 結果 | task_42c1294f099f | ctx_a0534d5450b4 | codex | 11-18 | ✅ 685ac4b 併入 master：根因為 Mac ~/hub-mac 的 client 是舊版（無 memory_agent auto-CC）；PM 同步 hub-hook/mail-client/lifecycle protocol（備份 ~/hub-mac/.bak-*），重送交接 #90 → bridge 02:40:56Z indexed（cursor 121）。#89 與 13 筆歷史交接回填未做（需另核准）；Windows 待 P-6 更新包 |
| P-6 結果 | task_50617645acc5 | ctx_3e70948daaf2 | codex | 11-18 | ✅ c6cd3c4＋26f78a2 併入 master：Windows 更新包 hub-win-L09-update.zip（sha256 5c3c7f8b…，24 檔＋SHA256SUMS，無秘密）＋手冊 docs/ops/windows-update-L09.md＋onboarding 上線版；PM 重跑 client 107 pass／13 skip；已上傳 Drive（zip 1HmgOcKQ…、手冊 1T5zMseq…）；待 YUI Windows 換檔 |
| P-5 結果 | task_8dd6fbfef145 | ctx_1933f8805812 | codex | 11-18 | ✅ R-06～R-10 各一 commit（bbd0c33…a85f3cf）併入 master；PM 重跑 bot 79、client＋gateway＋bridge＋acceptance 188 pass／13 skip 0 fail；未部署（下次部署帶上） |
| P-7 一行安裝＋自動更新（Mac/Win/Linux） | task_21248202e3f9 | ctx_8f43b10a9a54 | codex（worktree codex-P7） | 11-19 | 🔄 派工中（YUI：要給同學用，不要 Drive 傳檔）；發佈點 hub.nekonode.cloud/dist，部署需 Caddy reload，PM 另排 |
| P-8 GitHub 公開上架準備（作品集） | — | — | codex（worktree codex-P8） | 11-20 | 🔄 派工中；只準備到可推，push／公開需 YUI 確認 |
| P-7 結果 | task_21248202e3f9 | ctx_8f43b10a9a54 | codex | 11-18 | ✅ f67cb3b 併入 master：install.sh／install.ps1、hub update／doctor／uninstall、ops/release、Caddy /dist 路由；PM 重跑 bot 80、client＋acceptance 130 pass／13 skip、release 3 OK；未部署（需 Caddy reload＋bot 更新） |
| P-8 結果 | task_5dcca85dd263 | ctx_99971be99203 → P-8b ctx_46389981ed0a | codex＋PM | 11-18 | ✅ 去識別化 clone（217 commit，作者 yuipan0611 noreply；gitleaks 108→0）推到 github.com/yuipan0611/dont-be-a-meat-proxy（e344362）；GitHub CI run 44230018785 十個 job 全 success；YUI 同意後 2026-11-18 改 **PUBLIC**、private vulnerability reporting enabled |
| P-9 去識別化發佈腳本（公開鏡像增量更新） | task_11b2f212a58e | ctx_6f135baf058b | codex（worktree codex-P9） | 11-18 | ✅ 48a94d6 併入 master：ops/publish/（prepare/verify/diff/push --confirm、增量 fast-forward、不 force push）；Codex 實跑 220 commits 0 命中、公開版可 ff e344362→3582043；PM 補裝 git-filter-repo、建 hub-publish-ci:node22 後重跑 5/5 OK；尚未推更新 |
| P-7 部署 | — | — | PM | 11-18 | ✅ 2026-11-18 ~03:59–04:02Z：release 1.0.0（dce6c00）發佈到 /var/www/hub-downloads；Caddy 加 hub-client-downloads.routes 驗證後 reload 1 次；/install.sh、/install.ps1、/dist/* 200，POST 405，/dist/ 與 private.env 404，MCP 無 token 401，office 200；manifest 與 archive sha256 相符；重建 bot（含 P-5、/connect 附安裝指令）、llm-gateway、bank-proxy，重啟 memory-bridge，皆 running；備份 /root/neighbor-hub.pre-P7-20261118T035851Z、/root/caddy.pre-P7-*。待：真組員 /connect＋乾淨安裝、Windows PS 5.1／ACL |
| P-10 架構工作台範本化（各組 repo 同畫面） | task_c77198b2f688 | ctx_13357e77cb00 | codex（worktree codex-P10） | 11-18 | ✅ 0874067、705b885、aa3b29c、c03b0f7 併入 master：通用引擎＋選填 hub-map.yaml＋JS/TS/Python/Go/Java 掃描＋`hub map`＋L-08 組別地圖；PM npm ci 後重跑 web 27/27、client 109、release OK；截圖 docs/ui/template-*.png（10 張）；未部署（需 release 1.0.1＋web 重建）；無 yaml 時只有資料夾層、無連線 |
| 1.0.1 上線（P-10） | — | — | PM | 11-18 | ✅ 2026-11-18 ~05:15Z：release 1.0.1（aad2910，含 `hub map`）發佈；web 重建並 force-recreate；/ 200、/explorer.js 200、/api/architecture 無登入 401、manifest version 1.0.1、office 200；Caddy 未 reload、Mail 未重啟；備份 /root/neighbor-hub.pre-1.0.1-20261118T051438Z |
| P-11 `hub map init`：AI 產生 hub-map.yaml 草稿 | task_adbf32e707ba | ctx_4b47d531997d | codex（worktree codex-P11） | 11-18 | ✅ ea984b1 併入 master（1f1543a）；PM 重跑 web 33、client＋gateway 144、bank-proxy 41、release OK。**1.0.2 已發佈（YUI 選 B：只用規則草稿）** 2026-11-18 05:49Z，未啟用 compose.map-draft overlay、未建 map-draft key、未重啟服務；office 200。AI 補寫待 YUI 日後決定 |
| 交接動畫圖公開（YUI 經 Codex 提出） | — | — | PM | 11-18 | ✖ 取消：候選 fe33cb0（README＋docs/architecture/handoff 3 檔）驗證通過但未推；YUI：動畫不比原靜態圖好，放棄。公開版維持 e344362，publish state 未變，暫存候選已清除 |
| L-10 多種登入（Discord＋GitHub＋Google）＋邀請連結 | task_f9c4e5f91d86 | ctx_d3636f933cc5 | codex（worktree codex-L10） | 11-20 | 🔄 派工中；規格 docs/07c-ticket-L10-multi-login.md（YUI 11-19 核准） |
| L-10 結果 | task_f9c4e5f91d86 | ctx_d3636f933cc5 | codex | 11-19 | ✅ 18f3649 併入 master：member_identities／member_invites／檢視、GitHub（空 scope、數字 id）＋Google（openid、PKCE、id_token JWKS＋nonce、sub）、邀請 FOR UPDATE 一次性、web 發 token；PM 抽查：不存 provider token、不用 email；PM 重跑 web 33、bot 80、client 109、Python ops OK 0 fail；未部署（待 YUI 建 OAuth App） |
| Hub 隱私權政策 /privacy（Google OAuth 送審用） | — | — | codex（hub-oauth-privacy）＋PM | 11-19 | 🔄 e18d709 併入 master，PM 審閱內容（只收 sub、不存 Google token、可解除綁定）、web 34 pass；待 YUI 親口「部署」後與 L-10 一起上線 |
| L-10＋隱私權政策 部署 | — | — | PM | 11-19 | ✅ 2026-11-19 ~12:01–12:20Z（source ce83af7）：PG 部署前 dump 驗證（/root/l10/pre-L10-hub.dump）；migration 10 APPLY→重跑 SKIP；ops/postgres web-init group-a；OAuth secret 放 private/web（10002 0400），舊 hub-app.password 移到 /root/l10/fallback-web；/etc/neighbor-hub/l10.env 放兩個 Client ID；只重建 web；Caddy web.routes 加 /privacy、/invite/*、callback 不記 log——正式 Caddy 2.6.2 不認 log_skip，改 skip_log 後驗證通過 reload 1 次（repo 同步修正）。驗收：/privacy 200、首頁有 /privacy 連結、/api/overview 401、MCP 401、/auth/login/github→GitHub（Ov23li4t…）、/auth/login/google→Google（1055711412908-…）、/auth/login/discord 正常、假邀請 403、office 200、Mail／HubClock／PG 容器 ID＋StartedAt 未變。**另發現 hub-backup.service 自 11-19 03:17Z 失敗（Mail SQLite 備份複本 integrity check "never used" 頁）→ 派 P-12 ctx_f83a2cf2fa3e 調查** |
| P-12 Mail 備份失敗調查＋修正 | task_a9ee348c3b42 | ctx_f83a2cf2fa3e | codex（codex-P12） | 11-19 | ✅ 1f88abe 併入 master：根因為 Mail（FrankenSQLite）11-19 02:31Z 出現 15 個從未寫入的零孤兒頁，標準 SQLite 頁面快照完整性檢查拒絕，且 hub／Hindsight dump 因此整段沒跑；資料安全：92 則訊息 ID／標題／原文與 Mail API 一致；修法改用 Mail 原生快照（HUB_MAIL_BACKUP_MODE=native）並分段保留；PM 重跑 7＋Python ops OK；**已部署 2026-11-19 12:13Z（YUI 核准）**：新 ops/backup、ops/restore（舊版存 /root/p12-20261119T121327Z），drop-in p12-native.conf（HUB_MAIL_BACKUP_MODE=native），手跑 Result=success、Mail=ok PostgreSQL=ok Hindsight=ok；封裝 sha256 OK、restore --verify-only PASSED（92 則）、hub＋hindsight dump 皆可讀；下次 timer 11-20 03:15Z 待確認；office 200、無服務重啟 |
| Google 品牌覆核修正（首頁 nekonode、隱私權政策補強＋英文） | — | — | codex＋PM | 11-19 | ✅ 0d3654d 併入 master；YUI 核准後 2026-11-19 12:39Z 只重建 web：首頁 <h1>nekonode</h1>、title「nekonode · 專案工作台」、HEAD / 200、/privacy 200、/api/overview 401、MCP 401、office 200；待 Codex 向 Google 申請重新審查 |
| Discord bot 改名 nekonode（GUI 派工首例） | task_479696870db3 | ctx_edd4db473abb | codex-gui（delegate-gui.sh） | 11-19 | ✅ Application Name 與 Bot Username 皆為 nekonode；PM 以 bot API 驗證 |
| L-11 網頁專案管理＋nekonode 改名＋logo | task_23c13f109e95 | ctx_a467ff29e71e | codex（codex-L11） | 11-19 | ✅ 8bcea2b 併入 master：/login、總覽、任務、決策、專案助理、通知、帳號設定、架構白板；共用模組 project-management/；nekonode 改名（hub CLI 留別名）、貓 logo、PNG 120／512；PM 重跑 web 46、bot 80、client 109、Python ops OK、installer OK，0 fail；未部署（需 migration 20261125、web Mail writer＋gateway 憑證、重建 web＋bot、Caddy 路由） |
| L-11 部署 | — | — | PM | 11-19 | ✅ 2026-11-19 13:18–13:24Z（YUI 核准，source a4cc4a3）：PG dump 驗證；web 取得 hubbot.sender.json＋llm-gateway.key（10002 0400，與 bot 相同）；migration 20261125 APPLY→SKIP；重建 web＋bot（bot ready）；Caddy web.routes 加 /login 等頁面，驗證後 reload 1 次；/ 302→/login、/login、/privacy、品牌 SVG 200、/api/pm/dashboard 401、MCP 401、GitHub OAuth 正常、office 200；Mail／HubClock／PG／gateway 未變；release 1.0.3 發佈；備份 /root/neighbor-hub.pre-L11-20261119T131840Z、/root/l11/pre-L11-hub.dump |
| L-12 整合 YUI 11-18 新版架構白板（codex-webmcp 未提交原稿） | task_687d123ddba3 | ctx_13cd52fe97ff | codex（codex-webmcp） | 11-20 | 🔄 派工中：原稿 32 檔從未 commit、從未部署（VPS 所有備份皆無 draft.jsx／webmcp.js）；先原樣 commit 保存，再併入 master（保留 P-10／L-10／L-11、去掉雙層 header） |
| L-12 結果 | task_687d123ddba3 | ctx_13cd52fe97ff | codex（codex-webmcp） | 11-19 | ✅ 原稿原樣保存 a45b33d（codex/webmcp）；整合 0f848e7 併入 master；單一 nekonode 導覽＋新版白板（拖曳卡片、⌘K、全螢幕、小地圖、設計草稿、For Agents／WebMCP）；PM 重跑 web 56、bot、client 0 fail；並排截圖 docs/ui/l12-compare-*.png；未部署（重建 web＋Caddy 加 For Agents 路徑） |
| L-12 部署 | — | — | PM | 11-19 | ✅ 2026-11-19 14:03Z（YUI 核准，source 66e1f26）：只重建 web；Caddy web.routes 加 5 條 For Agents 路徑，驗證後 reload 1 次；/→/login、/login、/privacy、For Agents 5 路徑、board.js 200；/api/architecture、/api/pm/dashboard、MCP 皆 401；office 200；bot、Mail 未重啟；備份 /root/neighbor-hub.pre-L12-20261119T140322Z |
| GitHub RFC 9207 iss 修正 | — | — | PM | 11-19 | ✅ e73dd99（TDD：RED 1 fail→GREEN；web 58 pass）；YUI 核准後 14:13Z 只重建 web；/→302、/login 200、GitHub OAuth 302、/api/pm/dashboard 401、office 200；備份 /root/neighbor-hub.pre-ghiss-20261119T141328Z |
| W-1 nekonode 官網加入本產品線（nekonode-site repo） | task_f5da920769e8 | ctx_229cd45d1a7a | codex（nekonode-site-W1） | 11-20 | 🔄 派工中；nekonode-site 已 clone 至 ~/orca/projects/nekonode-site 並加入 Orca；main 合併即部署，push／PR 需 YUI 同意 |
| W-1 結果 | task_f5da920769e8 | ctx_229cd45d1a7a | codex（nekonode-site-W1） | 11-19 | ✅ e587596（分支 nekonode-site-W1，未 push）：首頁入口卡「nekonode 工作台／Don't be a meat proxy／邀請制」、/hub、/roadmap/hub、/guide/hub-start；隱私連 hub.nekonode.cloud/privacy；tsc OK、check:content 32 routes 0 err、test:content 25/25、build 41/41、320／390／1440 截圖 docs/hub-qa/；無命名待決。**待 YUI 同意後 push＋開 PR（Vercel 預覽）** |
| F-13 瀏覽器 Session 接手研究（YUI 自用遙控） | task_c9e866535a98 | ctx_098963baa104 | codex（codex-F13） | 11-20 | ✅ 研究完成（docs 併入 master；PoC 留 F-13 分支 spikes/）：結論走 B（connectOverCDP 遙控家機真瀏覽器，不複製 cookie）；本機 PoC：Chrome 157＋CfT 159 attach 讀既有分頁 200/新 context 401 通過、CfT 158 attach 逾時；A 擴充橋接通一筆偏好；DBSC-on Google 未實測（缺測試帳號）；B 個人唯讀 MVP 估 7–10 人日 |
| L-13 draw.io 編輯器內建白板 | task_7a367aaa9a5d（Codex 已停止） | ctx_4f92a6965704 | **PM-Emily 親自實作**（YUI 指定） | 11-20 | ✅ 8abecad 併入 master：自架 draw.io v32.6.10（sha256 固定）＋設計草稿「用 draw.io 編輯」＋雙向轉換＋/drawio/ 登入限定與專屬 CSP；web 67、bot 80、client 109、browser l13 1（真 Chrome＋真 draw.io，外部請求 0）；修好 L-12 手機頂列被蓋；文件 docs/15、runbook-L13；**未部署** |
| L-14 聊天頁（像 LINE，已送達／已讀綠燈、貓咪頭像） | task_c797556d39e2（後端） | ctx_93a997ef5ca3 | PM-Emily（UX＋前端）＋Codex（後端 18055f4） | 11-20 | ✅ 併入 master：/chat、chat.js／css、9 貓頭像＋走路圖、PWA、Mail 回條 API、客戶端 acknowledge；web 87、client 111、bot 80、browser l14 全過；**未部署**：需重建 web＋Caddy 路由＋客戶端 1.0.4 |
| L-13＋L-14 部署 | — | — | PM | 11-20 | ✅ 2026-11-20 12:10Z（YUI 核准「部屬」，source 90bec00）：draw.io v32.6.10 裝到 /var/lib/neighbor-hub/drawio（sha256 相符，118M）；只重建 web；Caddy web.routes 加 /drawio /drawio/* /chat /chat.js /chat.css /manifest.webmanifest，驗證後 reload 1 次；客戶端 1.0.4 發佈（manifest=1.0.4）。驗收：/chat 未登入→302、chat.js/css/manifest/貓咪圖 200、/drawio 與 /api/pm/chat* 未登入 401、office 200；Mail、HubClock、bot、DB、memory-bridge 啟動時間不變；以正式組別 DB 角色唯讀查聊天名單＝BlueLake/macos、RedStone/windows。部署中發現並修好 fetch-drawio 在 /tmp 跨磁碟 EXDEV（TDD，90bec00）。備份 /root/neighbor-hub.pre-L14-20261120T121055Z |
