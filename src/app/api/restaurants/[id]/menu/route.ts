import { NextResponse } from 'next/server';
import { getRestaurantMenuService } from '@/domain/catalog';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const menuData = await getRestaurantMenuService(id);
    if (!menuData) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Restaurant not found.' } }, { status: 404 });
    }
    return NextResponse.json(menuData);
  } catch (err: any) {
    return NextResponse.json({ error: { code: 'VALIDATION', message: err.message } }, { status: 400 });
  }
}
