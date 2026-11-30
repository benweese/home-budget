// The Worker's route types (`AppType`, read by the typed client in `data/api-data-source.ts`) mention `D1Database`,
// a workerd global the browser build doesn't have. The app never touches a database: this stand-in only lets
// TypeScript read the route types. (Pulling in the Worker's full type definitions would replace the DOM's own.)
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
interface D1Database {}
