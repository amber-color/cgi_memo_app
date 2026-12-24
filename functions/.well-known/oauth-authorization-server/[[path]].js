import { json, preflight, authServerMetadata } from '../../../lib/oauth.js';

export const onRequestGet = ({ request }) => json(authServerMetadata(new URL(request.url).origin));
export const onRequestOptions = preflight;
