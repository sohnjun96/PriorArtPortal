// Sign-in and account management must resolve the same login name.
export function parseLoginId(text: string) {
  const loginId = text.trim().normalize('NFKC').toLowerCase();
  const valid = /^[a-z0-9가-힣][a-z0-9가-힣._-]{1,31}$/.test(loginId);
  const reserved = valid && (loginId === 'admin' || loginId === 'portal-admin' || loginId.startsWith('sample-'));
  const error = !valid ? '아이디는 한글, 영문, 숫자로 시작하는 2~32자로 입력하세요. 점, 밑줄, 하이픈도 사용할 수 있습니다.'
    : reserved ? '예약된 아이디입니다. 다른 이름을 입력하세요.' : '';
  return { loginId, reserved, error };
}

// Apply only when setting a password. A previously issued password must still work.
export function passwordError(password: unknown) {
  if (typeof password !== 'string' || !password) return '비밀번호를 입력하세요.';
  if (password.length > 128) return '비밀번호가 너무 깁니다. 128자 이내로 입력하세요.';
  if (/['"`<>;\\\p{Cc}]/u.test(password)) return '비밀번호에 사용할 수 없는 문자가 포함되어 있습니다. 다른 문자를 입력해 주세요.';
  if (!password.trim()) return '공백만으로는 비밀번호를 설정할 수 없습니다.';
  return '';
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
