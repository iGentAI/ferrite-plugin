// @ts-check
/** @typedef {import("./instance-urls.d.mts").InstanceUrls} InstanceUrls */

/**
 * Public service locations, not authorization or a credential trust policy.
 * @param {string} baseDomain
 * @returns {Readonly<InstanceUrls>}
 */
export function instanceUrls(baseDomain) {
  if (typeof baseDomain !== "string" || baseDomain.length > 253 ||
      !baseDomain.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw new Error("FERRITE_BASE_DOMAIN must be a lowercase DNS name without a scheme, port, path, or credentials");
  }
  const origin = (/** @type {string} */ service) => `https://${service}.${baseDomain}`;
  return Object.freeze({
    baseDomain, dashboard: origin("dashboard"), docs: origin("docs"),
    mcp: `${origin("mcp")}/mcp`, packages: `${origin("packages")}/registry.json`,
    downloads: origin("downloads"), login: origin("login"),
    setup: `${origin("dashboard")}/agent-setup/SKILL.md`,
    firstApp: `${origin("dashboard")}/agent-setup/first-app/SKILL.md`,
  });
}

/**
 * @param {string} value
 * @param {string} service
 * @returns {Readonly<InstanceUrls>}
 */
export function instanceFromServiceOrigin(value, service) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash ||
      url.pathname !== "/" || !url.hostname.startsWith(`${service}.`)) {
    throw new Error(`Expected the canonical HTTPS ${service} origin; configure the instance explicitly`);
  }
  return instanceUrls(url.hostname.slice(service.length + 1));
}

/**
 * @param {string} value
 * @returns {Readonly<InstanceUrls>}
 */
export function instanceFromMcpEndpoint(value) {
  const url = new URL(value);
  if (url.pathname !== "/mcp" || url.search || url.hash || url.username || url.password) {
    throw new Error("Expected a canonical MCP endpoint; configure the package registry explicitly for a custom endpoint");
  }
  return instanceFromServiceOrigin(url.origin, "mcp");
}

/**
 * Render legacy authored examples for a selected instance at build time.
 * @param {string} text
 * @param {string} baseDomain
 * @returns {string}
 */
export function renderInstanceText(text, baseDomain) {
  const instance = instanceUrls(baseDomain);
  return text
    .replaceAll("https://docs.ferrite.cloud/agent-setup/", `${instance.dashboard}/agent-setup/`)
    .replace(/https:\/\/(dashboard|docs|mcp|packages|downloads|login)\.ferrite\.cloud(?=[/:\s\x60"'<)]|$)/g,
      (/** @type {string} */ _, /** @type {string} */ service) => `https://${service}.${instance.baseDomain}`)
    .replace(/https:\/\/ferrite\.cloud(?=[/\s\x60"'<)]|$)/g, `https://${instance.baseDomain}`);
}
