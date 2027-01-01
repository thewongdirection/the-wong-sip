/** Cloudflare Pages Function: POST /api/translation-token */
import type { Env } from '../../src/server/config';
import { handleTranslationTokenRequest } from '../../src/server/translationHandler';

export const onRequestPost = (context: { request: Request; env: Env }): Promise<Response> =>
  handleTranslationTokenRequest(context.request, context.env);
