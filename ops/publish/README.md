# 公開 GitHub 鏡像發佈

在私人工作 repo 執行。公開鏡像的推送由 PM 在對話中取得 YUI 明確同意後執行。Worker 交付到 `diff` 與驗證紀錄。

## 一次性準備

1. 安裝 Git、`git-filter-repo`、Gitleaks **8.30.1**、Python ≥ 3.10（含 PyYAML）和 Docker。執行 `git filter-repo --version`、`gitleaks version` 和 `python3 -c 'import yaml'` 確認依賴。
2. 在 repo 外建立 `~/.config/hub-publish/`（目錄模式 0700），下列三個檔案使用 0600。各命令可共用 `--config-dir <私有目錄>`。
3. 建立 `sensitive.txt`，從 P-8 的本機稽核資料和後續私有盤點補齊值。每行一個原值，或以 Tab 分隔類別與原值；空行與 `#` 開頭行會略過。類別有 `secret`、`ip`、`domain`、`org`、`user`、`launcher`、`local-path` 和 `maintainer`，純文字行視為 `secret`。
4. 建立 `identity`，一行填 P-8 作者 `<公開姓名> <公開 GitHub noreply 信箱>`（姓名本身無角括號）。可從已核對的 P-8 公開 commit 用 `git show -s --format='%an <%ae>' <P8_PUBLIC_HEAD>` 取得。
5. 建立 `state.json`，記下已驗證的基準配對。首次用 P-8 稽核的私有 `8e2eceb69aac82a7e1d56de31b1643ae67a8e55d` 與公開 `e344362df4045be1855c01cbb6379d306286bab9`。

```json
{
  "origin": "https://github.com/yuipan0611/dont-be-a-meat-proxy.git",
  "private_head": "<P8_PRIVATE_HEAD>",
  "public_head": "<P8_PUBLIC_HEAD>"
}
```

## 每次更新

| 指令 | 預期輸出與失敗處理 |
| --- | --- |
| `ops/publish/publish.sh prepare` | 印出新增、略過數量及工作目錄。把路徑填到下列 `"$WORK"`。若公開 HEAD 或私有基準對不上，請 PM 核對配對。遇到重播衝突，查看列出的檔案並處理私有變更，再做一次 prepare。 |
| `ops/publish/publish.sh verify --work-dir "$WORK"` | 兩次 Gitleaks 和敏感內容／作者檢查均為 0，離線各套件 `exit=0`，最後印出 `Verified <commit>`。有命中時依規則、commit、路徑及行號回查私有資料，修正後重新 prepare。缺快取或離線測試失敗時，查工作目錄內的 CI 日誌。 |
| `ops/publish/publish.sh diff --work-dir "$WORK"` | 印出公開基準、候選 HEAD、逐筆配對與空差異數。若公開端已移動，交 PM 核對來源 commit 後重建候選。 |
| `ops/publish/publish.sh push --work-dir "$WORK"` | 印出 `Dry-run` 和基準、候選 SHA。 |
| `ops/publish/publish.sh push --work-dir "$WORK" --confirm` | 限 PM 取得 YUI 明確同意後執行。通過候選 SHA、驗證輸入和遠端 ancestry 比對才向 `origin main` 發送標準 fast-forward push。遠端確認到達候選 SHA 後，原子更新私有配對。 |

`prepare` 可帶 `--work-dir <尚不存在的外部目錄>`。預設來源是此腳本所在 repo 的 `master`。保留工作目錄到 PM 完成審查；其中有候選、配對紀錄和驗證日誌，限本機保存。

若傳輸中斷，使用原先通過驗證的工作目錄重試。遠端已等於該候選時，確認流程可以補記配對；任何其他 HEAD 變動都需要 PM 重新核對。歷史中既有敏感命中會阻止驗證，須由 PM 處理公開端事件。

## 離線 CI

`verify` 從候選另做乾淨 clone，按公開版 `.github/workflows/ci.yml` 跑 Node matrix、Python ops／安裝器和 Go validator。Docker 使用 `--network none --pull never`；npm、Go 依賴由本機快取供應。透過 `HUB_PUBLISH_NODE_IMAGE`、`HUB_PUBLISH_NPM_CACHE`、`HUB_PUBLISH_GO_IMAGE`、`HUB_PUBLISH_GO_CACHE` 可沿用既有 P-8 映像與快取。Python 測試中的 Docker 整合案例依 workflow/env 略過，log 會留下 skip 數。

首次建立快取時，以核對過的公開 clone 設為 `"$SEED"`，在可連線時執行以下命令。依賴版本更新時，先核對候選鎖檔，再補齊快取。

```sh
docker build -t hub-publish-ci:node22 -f ops/publish/ci.Dockerfile ops/publish
GO_VERSION=$(awk '$1 == "go" {print $2; exit}' "$SEED/server/validator/go.mod")
docker pull "golang:$GO_VERSION-alpine"
docker run --rm --mount "type=bind,source=$SEED,target=/seed,readonly" \
  -v hub-publish-npm-cache:/root/.npm hub-publish-ci:node22 bash -euc '
    for package in bot web ops/bank-proxy; do
      mkdir -p "/tmp/$package"
      cp "/seed/$package"/package*.json "/tmp/$package/"
      npm ci --prefix "/tmp/$package" --ignore-scripts --no-audit --no-fund
    done
  '
docker run --rm --mount "type=bind,source=$SEED/server/validator,target=/seed,readonly" \
  -v hub-publish-go-cache:/go "golang:$GO_VERSION-alpine" sh -euc '
    cp /seed/go.mod /seed/go.sum /tmp/
    cd /tmp
    go mod download
  '
```

## 對照 P-8

- `rules/` 記錄 P-8 的路徑排除、內容替換和 mailmap 樣板，以及補上的一般 IP／token 檢查。發佈工具本身與本機狀態用於私人 repo。
- `prepare` 以 filter-repo 的 commit map 取得新私有 commit 的過濾結果，再依 `master` 的 first-parent 將樹差異套到現行公開 HEAD。新的 merge 以相對第一個 parent 的完整差異表示；清理後無檔案變更的 commit 略過。P-8 的作品集整理保留在公開基底。 [git-filter-repo 的 commit map 說明](https://github.com/newren/git-filter-repo/blob/main/Documentation/git-filter-repo.txt)
- `verify` 查 commit 訊息、作者、提交者、路徑、歷史檔案內容，以及每個歷史路徑/blob 的 Gitleaks 快照。保留 P-8 已核對的合成測試標記，任何新增或變更的行內允許標記都會被擋下。新截圖、壓縮檔等二進位資料仍需在私有 repo 先人工查閱畫面或內容。
- 測試命令為 `python3 -m unittest discover -s ops/publish/test -v`。測試用本機假 repo，至少需要上述 Node Docker 映像。
