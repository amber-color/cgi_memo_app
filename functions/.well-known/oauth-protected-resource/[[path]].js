import { json, preflight, resourceMetadata } from '../../../lib/oauth.js';

export const onRequestGet = ({ request }) => json(resourceMetadata(new URL(request.url).origin));
export const onRequestOptions = preflight;
