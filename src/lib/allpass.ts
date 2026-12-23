/**
 * 헬보올패스 결제 대조 공용 로직 (클라이언트/서버 공용 — 'use client' 없음).
 * BroJ 엑셀 업로드 경로와 BroJ API 자동 연동 경로가 '같은 판정 규칙'을 쓰도록 한곳에 모았다.
 */

/** 결제 1건의 정규화 형태. 엑셀 파서와 API 라우트가 모두 이 형태를 만든다. */
export interface Purchase {
  name: string;
  phone: string;
  product: string;
  amount: string;
  regDate: string; // yyyy-MM-dd
  status: string;
  tier: string;
  months: string;
}

/** 전화번호 정규화(숫자만). RegistrationsManager.normPhone과 동일 규칙. */
export const normPhone = (p: string) => (p || '').replace(/[^\d]/g, '');

/** 등급 키 추출(S프리미엄/프리미엄/골드/실버/블랙). 없으면 ''. */
export function tierKey(s: string): string {
  const n = (s || '').toLowerCase().replace(/[\s-]/g, '');
  if (n.includes('블랙')) return '블랙';
  if (n.includes('실버')) return '실버';
  if (n.includes('골드')) return '골드';
  if (n.includes('s프리미엄') || n.includes('에스프리미엄')) return 'S프리미엄';
  if (n.includes('프리미엄')) return '프리미엄';
  return '';
}

/** 'N개월' → 'N'. 없으면 ''. */
export function monthsOf(s: string): string {
  const m = (s || '').match(/(\d+)\s*개월/);
  return m ? m[1] : '';
}

/** 비교 대상(등급 올패스/패스권 + 이벤트)인지. 비회원·상품권·회차권 제외. */
export function isAllpassProduct(name: string): boolean {
  const n = (name || '').replace(/\s/g, '');
  if (!n) return false;
  if (n.includes('비회원') || n.includes('상품권') || n.includes('회차') || n.includes('회권')) return false;
  const hasTier = tierKey(name) !== '';
  const isPass = n.includes('올패스') || n.includes('패스권');
  const isEvent = n.includes('이벤트');
  return (hasTier && isPass) || (isEvent && (n.includes('올패스') || n.includes('프리미엄')));
}

/**
 * 우리 신규 이벤트(49,000). 실제 BroJ 상품명은 '2026년 1개월 프리미엄 올패스 이벤트'.
 * 공백 제거 후 2026 + 프리미엄올패스 + 이벤트 조합을 매칭(이전 표기 '2026이벤트프리미엄올패스'도 허용). 2026-09-21 시작.
 */
export const isNewEvent = (name: string) => {
  const n = (name || '').replace(/\s/g, '');
  return /2026.*프리미엄올패스.*이벤트/.test(n) || /2026.*이벤트.*프리미엄올패스/.test(n);
};
export const NEW_EVENT_START = '2026-09-21';
export const NEW_EVENT_START_MS = new Date(`${NEW_EVENT_START}T00:00:00+09:00`).getTime();

/** 활성(환불·만료·취소 제외). 빈 상태/활성/예정은 유효로 간주. */
export const isActiveStatus = (s: string) => !/(만료|환불|취소|미납|해지)/.test(s || '');
