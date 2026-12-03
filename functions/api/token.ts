/** Cloudflare Pages Function: POST /api/token */
import { handleTokenRequest, type Env } from '../../src/server/tokenHandler';

export const onRequestPost = (context: { request: Request; env: Env }): Promise<Response> =>
  handleTokenRequest(context.request, context.env);
