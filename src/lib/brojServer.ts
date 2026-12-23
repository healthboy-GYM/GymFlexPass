/**
 * BroJ(브로제이) REST API 서버 전용 클라이언트. 'use server' 전용 — 절대 클라이언트 번들에 import 금지.
 * API-KEY는 process.env.BROJ_API_KEY(App Hosting secret)에서만 읽는다. 브라우저로 키가 새면 안 된다.
 */
import 'server-only';

const BASE = 'https://api.broj.co.kr';
const PAGE_SIZE = 200; // API 최대
const MAX_PAGES = 200; // 안전 상한(그룹당)

export interface BrojGroup {
  group_id: string;
  name: string;
}

export interface BrojSale {
  paid_at: string;
  history_type: string; // PAYMENT | REFUND | ...
  product_name: string;
  member_id: string;
  customer_name: string;
  product_type: string;
  total_payment_price: number;
}

export interface BrojMember {
  member_id: string;
  phone_number: string;
  name: string;
  customer_status?: string;
}

function apiKey(): string {
  const k = process.env.BROJ_API_KEY;
  if (!k) throw new Error('BROJ_API_KEY 환경변수가 설정되지 않았습니다.');
  return k;
}

async function brojGet(path: string, params: Record<string, string | number | undefined>) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
  }
  const res = await fetch(url.toString(), {
    headers: { 'API-KEY': apiKey(), Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`BroJ ${path} ${res.status}: ${body.slice(0, 300)}`);
  }
  return res.json();
}

/** 전체 센터(그룹) 목록. groups 응답은 최상위가 배열이며, 이름 필드는 group_name. */
export async function fetchGroups(): Promise<BrojGroup[]> {
  const json = await brojGet('/v1/groups', {});
  const list: unknown[] = Array.isArray(json) ? json : (json?.value ?? json?.data ?? []);
  return list
    .map((g) => {
      const o = g as Record<string, unknown>;
      return { group_id: String(o.group_id ?? ''), name: String(o.group_name ?? o.name ?? '') };
    })
    .filter((g) => g.group_id);
}

/** 한 그룹의 기간 내 결제내역 전체(커서 페이지네이션). types=ALL로 받고 상품명으로 필터링은 호출측에서. */
export async function fetchSales(groupId: string, startDate: string, endDate: string): Promise<BrojSale[]> {
  const out: BrojSale[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const json = await brojGet(`/v1/groups/${groupId}/sales/history/products`, {
      start_date: startDate,
      end_date: endDate,
      types: 'ALL',
      page_size: PAGE_SIZE,
      cursor,
    });
    const rows: unknown[] = json?.data ?? [];
    for (const r of rows) {
      const o = r as Record<string, unknown>;
      out.push({
        paid_at: String(o.paid_at ?? ''),
        history_type: String(o.history_type ?? ''),
        product_name: String(o.product_name ?? ''),
        member_id: String(o.member_id ?? ''),
        customer_name: String(o.customer_name ?? ''),
        product_type: String(o.product_type ?? ''),
        total_payment_price: Number(o.total_payment_price ?? 0),
      });
    }
    const pg = json?.pagination;
    if (!pg?.has_next || !pg?.next_cursor) break;
    cursor = String(pg.next_cursor);
  }
  return out;
}

const RESOLVE_CONCURRENCY = 8;

/**
 * 판매건의 member_id → 전화번호를 해결한다.
 * 그룹당 회원이 수천~수만이라 전체 순회는 불가 → /v1/members 의 keyword 검색(이름·전화 모두 매칭)으로
 * 각 판매건의 customer_name 을 조회해 member_id 가 일치하는 회원의 전화번호만 핀포인트로 가져온다. 병렬 처리.
 * @param needed member_id → customer_name
 */
export async function resolveMemberPhones(
  groupId: string,
  needed: Map<string, string>,
): Promise<Map<string, BrojMember>> {
  const map = new Map<string, BrojMember>();
  const entries = Array.from(needed.entries()).filter(([, name]) => name && name.trim());
  if (entries.length === 0) return map;

  let idx = 0;
  const worker = async () => {
    while (idx < entries.length) {
      const [memberId, name] = entries[idx++];
      try {
        const json = await brojGet('/v1/members', { group_id: groupId, keyword: name });
        const rows: unknown[] = json?.data ?? [];
        const hit = rows
          .map((r) => r as Record<string, unknown>)
          .find((o) => String(o.member_id ?? '') === memberId);
        if (hit) {
          map.set(memberId, {
            member_id: memberId,
            phone_number: String(hit.phone_number ?? ''),
            name: String(hit.name ?? ''),
            customer_status: hit.customer_status ? String(hit.customer_status) : undefined,
          });
        }
      } catch {
        // 개별 실패는 무시(해당 건은 전화번호 공란으로 남아 매칭에서 빠짐)
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(RESOLVE_CONCURRENCY, entries.length) }, worker));
  return map;
}
