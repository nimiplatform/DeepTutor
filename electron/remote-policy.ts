import schema from '../web/contracts/schema/openapi.json' with { type: 'json' };

export type BusinessMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type BusinessRoute = Readonly<{ id: string; method: BusinessMethod; template: string; operation: string; parameters: readonly string[] }>;
const methods = new Set(['get', 'post', 'put', 'patch', 'delete']);
const domains: Record<string, string> = {
  sessions: 'learning', dashboard: 'learning', capabilities: 'learning', modules: 'learning', books: 'learning', courses: 'learning',
  calendar: 'learning', creations: 'learning', 'learning-journal': 'learning', 'task-board': 'learning',
  'mastery-paths': 'learning', 'question-notebook': 'learning', reading: 'learning', 'video-learning': 'learning',
  visualizers: 'learning', voice: 'learning',
  'knowledge-bases': 'knowledge', documents: 'documents', notebooks: 'documents', 'file-preview': 'documents',
  memory: 'memory', settings: 'preferences', tools: 'preferences', auth: 'accounts',
};

const FORBIDDEN_ROUTE_SEGMENTS = new Set([
  'admin', 'system', 'mcp', 'mcp-servers', 'internal', '_internal', 'debug', 'upload-link',
]);

const ALLOWED_SETTINGS_ROUTES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['/api/settings', new Set(['get'])],
  ['/api/settings/status', new Set(['get'])],
  ['/api/settings/readiness', new Set(['get'])],
  ['/api/settings/display', new Set(['get'])],
  ['/api/settings/ui', new Set(['get', 'put'])],
  ['/api/settings/nimi-speech-voice', new Set(['put'])],
  ['/api/settings/page-customization', new Set(['get'])],
  ['/api/settings/page-customization/chat', new Set(['put'])],
  ['/api/settings/page-customization/learning', new Set(['put'])],
]);

const ALLOWED_AUTH_ROUTES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['/api/auth/status', new Set(['get'])],
  ['/api/auth/login', new Set(['post'])],
  ['/api/auth/logout', new Set(['post'])],
  ['/api/auth/profile', new Set(['get', 'put'])],
  ['/api/auth/profile/learner-profile', new Set(['get', 'put'])],
  ['/api/auth/avatar/{user_id}', new Set(['get'])],
]);

const ALLOWED_VISUALIZER_ROUTES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['/api/visualizers/list', new Set(['get'])],
  ['/api/visualizers/{visualizer_id}/assets/{asset_path}', new Set(['get'])],
]);

const ALLOWED_WEBSOCKET_PATH = /^\/ws(?:\/(?:books|questions\/judge|mastery-paths)|\/knowledge-bases\/[^/]+\/progress)?$/;

const DENIED_KB_STATIC_FIRST_SEGMENT_RE =
  /^\/api\/knowledge-bases\/(?:configs|connect-folder|connect-ima|connect-kiwix|connect-lightrag-server|connect-marginnote4|connect-obsidian|connect-weknora|kiwix-articles|kiwix-catalog|list-ima|probe-folder|probe-ima|probe-kiwix|probe-lightrag-server|probe-weknora|rag-pipelines|rag-providers)(?:\/|$)/iu;

function matchesDeniedConcretePath(candidate: string): boolean {
  if (candidate.split('/').slice(1).some((segment) => FORBIDDEN_ROUTE_SEGMENTS.has(segment.toLowerCase()))) {
    return true;
  }
  if (/^\/api\/sessions\/[^/]+\/purge$/iu.test(candidate)) return true;
  if (DENIED_KB_STATIC_FIRST_SEGMENT_RE.test(candidate)) return true;
  if (/^\/api\/knowledge-bases\/[^/]+\/(?:config|link-folder|linked-folders|sync-folder|github-source|github-sources|sync-github|web-source|web-sources|web-source-sync|sync-web)(?:\/|$)/iu.test(candidate)) return true;
  if (/^\/api\/reading\/library\/import-(?:urls|zim-article)(?:\/|$)/iu.test(candidate)) return true;
  if (/^\/api\/video-learning\/(?:invidious(?:\/|$)|materials\/resolve$)/iu.test(candidate)) return true;
  return false;
}

function hasTraversalSegment(candidate: string): boolean {
  return candidate.split('/').slice(1).some((segment) => segment === '.' || segment === '..');
}

/** Runtime concrete-path deny patterns (must run before parameterized OpenAPI regex matching so `:kb_name` cannot shadow static SSRF/admin subpaths). */
export function isDeniedBusinessRoutePath(pathname: string): boolean {
  if (!pathname || !pathname.startsWith('/')) return true;
  const lowerRaw = pathname.toLowerCase();
  if (
    pathname.includes('//')
    || pathname.includes('\\')
    || pathname.includes('#')
    || lowerRaw.includes('%2f')
    || lowerRaw.includes('%5c')
    || /[\u0000-\u001f\u007f]/u.test(pathname)
    || hasTraversalSegment(pathname)
  ) {
    return true;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return true;
  }
  if (
    !decoded.startsWith('/')
    || decoded.includes('//')
    || decoded.includes('\\')
    || decoded.includes('#')
    || /[\u0000-\u001f\u007f]/u.test(decoded)
    || hasTraversalSegment(decoded)
  ) {
    return true;
  }
  return matchesDeniedConcretePath(pathname) || matchesDeniedConcretePath(decoded);
}

/** The existing backend contract owns the routes. Native machine/service setup, RCE, SSRF, and admin routes stay on the PC. */
function exposed(method: string, route: string): boolean {
  if (isDeniedBusinessRoutePath(route)) {
    return false;
  }
  if (route.startsWith('/files/')) return method === 'get';
  const domain = route.split('/')[2];
  if (!domain || !domains[domain]) return false;
  if (domain === 'auth') {
    return ALLOWED_AUTH_ROUTES.get(route)?.has(method) ?? false;
  }
  if (domain === 'settings') {
    return ALLOWED_SETTINGS_ROUTES.get(route)?.has(method) ?? false;
  }
  if (domain === 'visualizers') {
    return ALLOWED_VISUALIZER_ROUTES.get(route)?.has(method) ?? false;
  }
  if (domain === 'capabilities') {
    return route === '/api/capabilities/registered' && method === 'get';
  }
  if (domain === 'modules') {
    return route === '/api/modules' && method === 'get';
  }
  if (domain === 'memory') {
    return route === '/api/memory/overview' && method === 'get';
  }
  return true;
}

export const businessRoutes: readonly BusinessRoute[] = Object.entries(schema.paths).flatMap(([template, entry]) =>
  Object.keys(entry).filter(method => methods.has(method) && exposed(method, template)).map(method => {
    const domain = template.startsWith('/files/') ? 'documents' : domains[template.split('/')[2] ?? ''] ?? 'preferences';
    return { id: `${method.toUpperCase()} ${template}`, method: method.toUpperCase() as BusinessMethod,
      template, operation: `${domain}.${method === 'get' ? 'read' : 'write'}`,
      parameters: [...template.matchAll(/\{([^}]+)\}/g)].map(match => match[1]!) };
  }),
);
const byId = new Map(businessRoutes.map(route => [route.id, route]));

type CompiledBusinessRoute = Readonly<{ method: BusinessMethod; pattern: RegExp }>;
const compiledBusinessRoutes: readonly CompiledBusinessRoute[] = businessRoutes.map((route) => ({
  method: route.method,
  pattern: new RegExp(
    '^'
      + route.template
        .split(/(\{[^}]+\})/g)
        .map((part) => (part.startsWith('{') ? '[^/]+' : part.replace(/[.*+?^$()|[\]\\]/g, '\\$&')))
        .join('')
      + '$',
  ),
}));

/** Fine-grained defense-in-depth route guard used by the local pc-app-tunnel forwarder. */
export function isExposedBusinessHttpRoute(method: string, pathname: string): boolean {
  const upperMethod = method.toUpperCase();
  if (upperMethod === 'GET' && (pathname === '/api/settings/status' || pathname === '/files/outputs/file')) return true;
  if (isDeniedBusinessRoutePath(pathname)) {
    return false;
  }
  return compiledBusinessRoutes.some(
    (entry) => entry.method === upperMethod && entry.pattern.test(pathname),
  );
}

export function isExposedBusinessWebSocketPath(pathname: string): boolean {
  return ALLOWED_WEBSOCKET_PATH.test(pathname);
}

export function resolveBusinessRoute(operation: string, routeId: string, parameters: Record<string, string>, query: string): { route: BusinessRoute; path: string } {
  const route = byId.get(routeId);
  if (!route || route.operation !== operation) throw new Error('This operation is not exposed to the Web workspace. Use its PC control.');
  if (Object.keys(parameters).length !== route.parameters.length || route.parameters.some(key => !Object.hasOwn(parameters, key))) throw new Error('The request does not match its declared route parameters.');
  const pathname = route.template.replace(/\{([^}]+)\}/g, (_all, key: string) => {
    const value = parameters[key];
    if (typeof value !== 'string' || !value || value.length > 4096 || /[\u0000-\u001f\u007f]/.test(value)
      || value.startsWith('/') || value.startsWith('\\') || value.split(/[\\/]/).some(part => part === '.' || part === '..')) throw new Error('Invalid route parameter.');
    return encodeURIComponent(value);
  });
  if (query.length > 16384 || query.includes('#') || query.startsWith('?')) throw new Error('Invalid request query.');
  return { route, path: pathname + (query ? `?${query}` : '') };
}
