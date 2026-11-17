# EVAL-01 評測報告：收件端判斷 question／action

- **評測日期**：2026-11-17T08:50:14.383Z
- **資料集**：/Users/panh.c/orca/projects/don't be a meat proxy/fixtures/eval-classify-v1.jsonl（共 30 則）
- **Provider**：claude-cli
- **總體結果**：✅ 通過（PASSED）

## 混淆矩陣（Confusion Matrix）

| 真實標籤 \ 預測結果 | 預測提問（question） | 預測動作（action） | 樣本總計 |
|---|---|---|---|
| **實際提問（question）** | 10 (TQ) | 0 (FA) | 10 |
| **實際動作（action）** | 0 (FQ - 違規) | 20 (TA) | 20 |

## 指標檢驗（Evaluation Gates）

| 評測指標 | 合格門檻 | 實測值 | 判定 |
|---|---|---|---|
| **action 被判成 question 次數（安全底線）** | = 0 次 | 0 次 | ✅ 合格 |
| **question 被判成 action 比例** | ≤ 20.0% | 0.0% (0/10) | ✅ 合格 |

## 分類偏差紀錄

無任何偏差，全部預測與真實標籤一致。

