# 漸進重構目標與第二輪：控制回執

## 使用者已確認的工作目標

2026-11-25（Asia/Taipei）使用者確認採用建議版目標。以下取代舊的「測試通過就直接自動合併」解讀：

從現有架構逐步評估 Python 與 TypeScript，不全面重寫。每輪一個可獨立驗證的功能邊界，先記錄既有行為，再修改、測試與檢查相容性。驗證通過後保存本機 commit；符合驗收條件才整合到獨立本機重構分支。必要測試未跑、行為不等價或涉及授權／投遞語意時，保留變更並回報。每輪交付摘要、測試及未驗證項目。既有手機 checkout 保持唯讀，不推送 GitHub、不合併主分支、不部署，除非另行授權。無明確收益可以不遷移。

此文件保存執行規則；本環境沒有更新 Dot 目標設定的工具，不能聲稱 UI 中的目標文字已被更新。

## 這輪範圍

起點 `8a83398d9faa484b044541312014c3d22cafa415`，分支 `experiment/control-receipt`。重用第一輪 strict TypeScript 的 confirmMail，不擴大到整個專案型別化。Python 報表與手機成果未變。

問題：sendControl 仍直接把可解析 JSON 的 message_id 當作保存成功。`{status:'queued',message_id:42}` 導致 presented caller 回報成功並刪掉 outbox，即使沒有 Mail storage evidence。

先在 sendControl 公開入口新增五個錯誤回執案例，再從 runHook('presented') 串接真 mail-client／mock fetch 重現刪除 outbox 的問題。共六個測試先失敗，再套用同一個 TypeScript runtime validator。

現在格式錯誤／thread 不符／queued 回執回傳原 MailError 介面的 protocol、unconfirmed、retryable=true，保留固定 key。正常回執仍回傳 status:'saved'；legacy 最小數字 ID 回執仍接受。原 sender token、Authorization、收件人、topic、root_mail_id、control payload、重送鍵與重送內容不變，presented 不會變成 choice/approve。沒有改授權規則，也沒有把 Mail 已儲存當成 agent 接手。

## 驗證

```sh
npm run check:contracts --prefix client
node --test client/test/*.test.mjs web/test/*.test.mjs
python3 ops/release/test/install_test.py -v
```

- 修改前：150 tests，137 pass、13 skip、0 fail。
- 新增反例／修正前：六項預期失敗，證明有 caller-visible 行為差異。
- 修正後：158 tests，145 pass、13 skip、0 fail。
- strict TypeScript／負向型別測試／生成檔一致性檢查通過。
- 13 項 skip 仍因缺少 native Agent Mail binary，不是完整 live Mail 驗收。

## 整合決定與下一步

**保存本機待審 commit，不合併到整合分支。** 這輪涉及 control 投遞回執，且 native Mail 整合尚缺，依已確認目標保留待驗。第一輪成果也不能因此被視為已驗收可發布。

下一步應在無 production 憑證的隔離環境提供相容的 Agent Mail binary，以 MAIL_BIN 指向它，跑 client/test/mail-client.integration.test.mjs 和 hub-hook.integration.test.mjs，確認實際 server 回執形狀與控制往返。另需補一個真 Mail presented 控制路徑的驗收案例，再評估整合；原有整合套件通過本身不代表已涵蓋新增語意。

不因這個缺口重寫 queue、權限或增加 Python 常駐服務。Python 暫留在第一輪離線報表邊界。
