// Sign-in and account management must resolve the same login name.
export function parseLoginId(text: string) {
  const loginId = text.trim().normalize('NFKC').toLowerCase();
  const valid = /^[a-z0-9가-힣][a-z0-9가-힣._-]{1,31}$/.test(loginId);
  const reserved = valid && (loginId === 'admin' || loginId === 'portal-admin' || loginId.startsWith('sample-'));
  const error = !valid ? '아이디는 한글, 영문, 숫자로 시작하는 2~32자로 입력하세요. 점, 밑줄, 하이픈도 사용할 수 있습니다.'
    : reserved ? '예약된 아이디입니다. 다른 이름을 입력하세요.' : '';
  return { loginId, reserved, error };
}

export const passwordHint = '비밀번호는 15~128자로 입력하세요. 공백도 사용할 수 있습니다.';
export function passwordError(password: unknown) {
  return typeof password === 'string' && password.trim() && !/[\r\n\0]/.test(password) &&
    Array.from(password).length >= 15 && password.length <= 128 ? '' : passwordHint;
}

type Member = { bureau: string; division: string; role: string; disabledAt?: string };

// The directory contains one row per account, even for managers assigned to several bureaus.
export function participation(accounts: Member[], groups: string[], by: 'bureau' | 'division') {
  const counts = new Map(groups.map(name => [name, 0]));
  let total = 0;
  for (const account of accounts) {
    if (account.disabledAt || account.role === 'admin') continue;
    const name = account[by];
    counts.set(name, (counts.get(name) ?? 0) + 1);
    total++;
  }
  return { counts, total };
}
