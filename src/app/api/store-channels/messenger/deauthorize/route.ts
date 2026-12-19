import { handleMetaLifecycleCallback } from '@/server/services/meta-lifecycle-callback';
export const dynamic = 'force-dynamic';
export function POST(request: Request) { return handleMetaLifecycleCallback(request, false); }
