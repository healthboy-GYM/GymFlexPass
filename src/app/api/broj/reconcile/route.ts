/**
 * 관리자 전용: BroJ API에서 헬보올패스 결제내역을 당겨 PaymentReconcile가 쓰는 Purchase[] 형태로 반환.
 * 인증: Firebase ID 토큰(Authorization: Bearer ...)을 Identity Toolkit accounts:lookup으로 검증 → 이메일 allowlist 확인.
 * 키 보안: BROJ_API_KEY는 서버에서만 사용(brojServer). 응답에는 결제건만 담고 그 외 회원 PII는 내려보내지 않는다.
 */
import { NextRequest, NextResponse } from 'next/server';
import { isAllpassProduct, tierKey, monthsOf, type Purchase } from '@/lib/allpass';
import { fetchGroups, fetchSales, resolveMemberPhones } from '@/lib/brojServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// firebase.ts의 공개 웹 API 키(공개값 — 토큰 검증 엔드포인트 식별용).
const FIREBASE_WEB_API_KEY = 'AIzaSyCmrOG6sFXRi_dH7FcuoD6WsDdzOO-7ak4';

// firestore.rules의 관리자 이메일과 동일. 필요 시 BROJ_ADMIN_EMAILS(콤마구분)로 추가 허용.
const ADMIN_EMAILS = new Set(
  ['healthboygym@healthboygym.com', ...(process.env.BROJ_ADMIN_EMAILS ?? '').split(',')]
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
);

/** Bearer 토큰에서 검증된 이메일을 얻는다. 실패 시 null. */
async function verifyIdToken(idToken: string): Promise<string | null> {
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_WEB_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        cache: 'no-store',
      },
    );
    if (!res.ok) return null;
    const json = await res.json();
    const user = json?.users?.[0];
    if (!user?.email) return null;
    // 이메일 인증 여부는 보지 않는다(관리자 계정이 미인증일 수 있고, firestore.rules도 이메일 allowlist만 확인).
    return String(user.email).toLowerCase();
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  // 1) 인증
  const auth = req.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) {
    return NextResponse.json({ error: '인증 토큰이 없습니다.' }, { status: 401 });
  }
  const email = await verifyIdToken(token);
  if (!email) {
    return NextResponse.json({ error: '유효하지 않은 토큰입니다.' }, { status: 401 });
  }
  if (!ADMIN_EMAILS.has(email)) {
    return NextResponse.json({ error: '관리자 권한이 없습니다.' }, { status: 403 });
  }

  // 2) 파라미터
  const { searchParams } = new URL(req.url);
  const start = searchParams.get('start') || '';
  const end = searchParams.get('end') || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
    return NextResponse.json({ error: 'start/end 날짜(YYYY-MM-DD)가 필요합니다.' }, { status: 400 });
  }

  // 3) BroJ 조회
  try {
    const groups = await fetchGroups();
    const purchases: Purchase[] = [];
    let groupsWithSales = 0;

    for (const g of groups) {
      const sales = await fetchSales(g.group_id, start, end);
      const allpass = sales.filter((s) => isAllpassProduct(s.product_name));
      if (allpass.length === 0) continue;
      groupsWithSales++;

      const needed = new Map<string, string>();
      for (const s of allpass) {
        if (s.member_id && !needed.has(s.member_id)) needed.set(s.member_id, s.customer_name);
      }
      const memberMap = await resolveMemberPhones(g.group_id, needed);

      for (const s of allpass) {
        const m = memberMap.get(s.member_id);
        purchases.push({
          name: s.customer_name || m?.name || '',
          phone: m?.phone_number || '',
          product: s.product_name,
          amount: String(s.total_payment_price ?? ''),
          regDate: (s.paid_at || '').slice(0, 10),
          status: /REFUND|CANCEL/i.test(s.history_type) ? '환불' : '',
          tier: tierKey(s.product_name),
          months: monthsOf(s.product_name),
        });
      }
    }

    // 최신 결제 먼저
    purchases.sort((a, b) => (a.regDate < b.regDate ? 1 : a.regDate > b.regDate ? -1 : 0));

    return NextResponse.json({
      purchases,
      meta: {
        groups: groups.length,
        groupsWithSales,
        count: purchases.length,
        start,
        end,
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'BroJ 조회 실패';
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
