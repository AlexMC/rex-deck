// Files the bundle carries as text (see the "text" plugin in rollup.config.mjs).
declare module "*.lua" {
  const text: string;
  export default text;
}

declare module "*.svg" {
  const text: string;
  export default text;
}
