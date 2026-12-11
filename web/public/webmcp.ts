import {pageAncestors, pageHash, searchPages} from './pages.ts';

const text = (maxLength) => ({type:'string', minLength:1, maxLength});
const schema = (properties, required = []) => ({
  type:'object', properties, required, additionalProperties:false,
});
const pageId = {...text(320), description:'頁面 ID，可從搜尋結果取得。'};

export const architectureTools = [
  {
    name:'search_architecture',
    title:'搜尋架構',
    description:'依使用者的關鍵字搜尋 Hub 的服務、模組、函式和流程。回傳頁面 ID、摘要與白板連結。',
    inputSchema:schema({
      query:{...text(120), description:'要找的名稱或關鍵字，例如 Mac 交接到 Windows、Mail、sendItem。'},
      limit:{type:'integer', minimum:1, maximum:12, description:'最多回傳幾筆，預設 6 筆。'},
    }, ['query']),
    annotations:{readOnlyHint:true},
  },
  {
    name:'get_architecture_page',
    title:'讀取架構頁面',
    description:'讀取指定白板頁面的說明、關聯零件與建置快照來源。流程頁附教學步驟。省略 ID 時讀取目前白板頁面。',
    inputSchema:schema({page_id:pageId}),
    annotations:{readOnlyHint:true},
  },
  {
    name:'open_architecture_page',
    title:'打開架構白板頁面',
    description:'在目前分頁切換到指定的白板頁面，更新目錄、麵包屑與網址。用於使用者想在畫面上查看某個零件或流程時。',
    inputSchema:schema({page_id:pageId}, ['page_id']),
    annotations:{readOnlyHint:false},
  },
];

const failure = (code, message) => ({ok:false, error:{code,message}});

function validInput(input, inputSchema) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const {properties, required} = inputSchema;
  return required.every(key => Object.hasOwn(input, key))
    && Object.entries(input).every(([key, value]) => {
      if (!Object.hasOwn(properties, key)) return false;
      const rule = properties[key];
      if (rule.type === 'string') return typeof value === 'string'
        && value.trim().length >= rule.minLength && value.length <= rule.maxLength;
      return Number.isInteger(value) && value >= rule.minimum && value <= rule.maximum;
    });
}

export function supportsWebMcp(context) {
  return typeof context?.registerTool === 'function';
}

export function connectArchitectureTools({context, authorize, run, onStatus}) {
  if (!supportsWebMcp(context)) {
    onStatus('unsupported');
    return () => {};
  }

  const lifetime = new AbortController();
  let ready = false;
  const stop = () => lifetime.abort();

  async function execute(tool, input, options) {
    const caller = options?.signal;
    const signal = caller ? AbortSignal.any([lifetime.signal, caller]) : lifetime.signal;
    if (signal.aborted) return failure('CANCELLED', '工具呼叫已取消。');
    if (!ready) return failure('UNAVAILABLE', '白板正在接上 WebMCP，請稍後再試。');
    if (!validInput(input, tool.inputSchema)) {
      return failure('INVALID_INPUT', '請依工具欄位提供有效的查詢或頁面 ID。');
    }
    try {
      await authorize(signal);
      if (signal.aborted) return failure('CANCELLED', '工具呼叫已取消。');
      const result = run(tool.name, input);
      if (result === null) return failure('PAGE_NOT_FOUND', '找不到可讀取的架構頁面，請先搜尋頁面 ID。');
      return {ok:true, data:result};
    } catch (error) {
      if (error?.status === 401) return failure('SIGN_IN_REQUIRED', '請重新登入，或請專案負責人確認成員資格。');
      if (signal.aborted) return failure('CANCELLED', '工具呼叫已取消。');
      return failure('UNAVAILABLE', '暫時無法取得架構資料，請稍後再試。');
    }
  }

  async function register() {
    try {
      for (const tool of architectureTools) {
        if (lifetime.signal.aborted) return;
        await context.registerTool({
          ...tool, execute:(input, options) => execute(tool, input, options),
        }, {signal:lifetime.signal});
      }
      if (!lifetime.signal.aborted) {
        ready = true;
        onStatus('ready');
      }
    } catch {
      if (lifetime.signal.aborted) return;
      stop();
      onStatus('unavailable');
    }
  }

  void register();
  return stop;
}

export function createArchitectureActions({map, pages, flows, origin, currentPage, openPage}) {
  const snapshot = map.codeSnapshot;
  const provenance = {
    revision:snapshot.revision,
    dirty:snapshot.dirty,
    snapshot_hash:snapshot.snapshotHash,
    scope:'build_snapshot',
  };
  const revisionIsExact = !snapshot.dirty && /^[a-f\d]{40}$/i.test(snapshot.revision);
  const ref = revisionIsExact ? snapshot.revision : map.ref;
  const urlFor = (id) => new URL('/architecture' + pageHash(id), origin).href;
  const summary = (page) => ({
    page_id:page.id,
    title:page.name,
    kind:page.kind,
    summary:page.description ?? '',
    url:urlFor(page.id),
  });

  function sourcesFor(page) {
    const detail = page?.detail;
    if (!detail) return [];
    const sources = detail.sources ?? (detail.path ? [{path:detail.path, line:detail.startLine ?? 1}] : []);
    return sources.slice(0, 5).map(({path, line}) => {
      const pathParts = ((map.pathPrefix ?? '') + path).split('/').map(encodeURIComponent).join('/');
      const link = ref && map.repo ? 'https://github.com/' + map.repo + '/blob/' + encodeURIComponent(ref)
        + '/' + pathParts + '#L' + line : null;
      return {
        path, line, github_url:link,
        version:revisionIsExact ? 'snapshot_revision' : 'repository_reference',
        ...(page.symbolId && {snapshot_url:urlFor('code:' + page.symbolId)}),
      };
    });
  }

  function read(pageId) {
    let page = pageId ? pages.get(pageId) : currentPage();
    if (!pageId && page?.kind === 'code') page = pages.get(page.parent);
    if (!page || page.kind === 'code') return null;
    const flow = flows.find(item => item.id === page.flowId);
    const steps = flow?.steps.map(([serviceId, title, description, protocol], index) => {
      const servicePageId = 'service:' + serviceId;
      const references = map.flowSources?.[flow.id] ?? {};
      const symbolIds = Object.hasOwn(references,title) ? references[title] : null;
      return {
        order:index + 1, title, description, protocol, service_page_id:servicePageId,
        sources:symbolIds
          ? symbolIds.flatMap(id => sourcesFor(pages.get('fn:' + id)))
          : sourcesFor(pages.get(servicePageId)),
      };
    });
    const relatedIds = new Set([
      ...(steps?.map(step => step.service_page_id) ?? []),
      ...page.children,
      ...(page.serviceId ? map.atlas.connections
        .filter(link => link.from === page.serviceId || link.to === page.serviceId)
        .map(link => 'service:' + (link.from === page.serviceId ? link.to : link.from)) : []),
    ]);
    const related = [...relatedIds].map(id => pages.get(id))
      .filter(item => item && item.kind !== 'code' && item.id !== page.id)
      .slice(0, 8);
    return {
      ...summary(page),
      summary:flow?.description ?? page.description ?? '',
      breadcrumbs:pageAncestors(pages, page.id).map(({name}) => name),
      related:related.map(summary),
      sources:sourcesFor(page),
      snapshot:provenance,
      ...(steps && {steps, step_scope:'tutorial_sequence'}),
    };
  }

  return {
    search_architecture({query, limit = 6}) {
      return {matches:searchPages(pages, query, limit).map(summary), snapshot:provenance};
    },
    get_architecture_page({page_id}: {page_id?: string}) {
      return read(page_id);
    },
    open_architecture_page({page_id}) {
      const page = pages.get(page_id);
      if (!page || page.kind === 'code') return null;
      openPage(page.id);
      return {page_id:page.id, title:page.name, url:urlFor(page.id)};
    },
  };
}
