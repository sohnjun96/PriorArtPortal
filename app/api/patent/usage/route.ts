import { patentGuard } from '@/app/lib/portal/legacy';
import { NextResponse } from 'next/server';
import { getApiUsage, WORKSPACE_USER_ID } from '@/app/lib/db';
import { errorResponse } from '@/app/lib/http';

export async function GET(request: Request) {
  const blocked = await patentGuard(request);
  if (blocked) return blocked;
  try {
    return NextResponse.json(await getApiUsage(WORKSPACE_USER_ID), {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
