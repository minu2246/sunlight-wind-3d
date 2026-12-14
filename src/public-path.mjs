export function publicAssetAllowed(pathname) {
  return /^\/(index\.html|style\.css)$/.test(pathname)
    || /^\/src\/[a-z0-9-]+\.mjs$/.test(pathname)
    || /^\/docs\/[a-z0-9.-]+\.md$/.test(pathname);
}
