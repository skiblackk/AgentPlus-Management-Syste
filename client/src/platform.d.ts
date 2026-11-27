export {};
declare global {
  interface Window {
    __APP_CONFIG__?: {
      devAuth?: boolean;
      passwordAuth?: boolean;
      projectId?: string;
      oauthPortalUrl?: string;
      apiUrl?: string;
      apiBrowserKey?: string;
    };
  }
}
