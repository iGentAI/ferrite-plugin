export interface InstanceUrls {
  baseDomain: string; dashboard: string; docs: string; mcp: string;
  packages: string; downloads: string; login: string; setup: string; firstApp: string;
}
export function instanceUrls(baseDomain: string): InstanceUrls;
export function instanceFromServiceOrigin(value: string, service: string): InstanceUrls;
export function instanceFromMcpEndpoint(value: string): InstanceUrls;
export function renderInstanceText(text: string, baseDomain: string): string;
