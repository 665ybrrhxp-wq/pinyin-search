#!/usr/bin/env node
/**
 * 사람마다 AI 비밀번호 만들기 → Cloudflare 비밀값 ACCESS_PASSWORDS 로 바로 저장
 *
 *   node scripts/set-passwords.mjs 나 민수 지영
 *
 * - 이름마다 알아보기 쉬운 무작위 비밀번호(예: 7k2m-9xqa-4fpe, 약 59비트)를 만들어 이 터미널에만 보여 줌
 *   (파일로 저장하지 않음 — 화면에 나온 것을 각자에게 따로 전해 주세요)
 * - 저장은 `wrangler secret put` 에 표준 입력으로 넘김 → 명령 기록·로그에 남지 않음
 * - 지금 있는 비밀번호 목록을 통째로 바꿈 (예전 비밀번호는 더 이상 안 됨) → 앱에서 새 비밀번호로 다시 입력
 * - 하루 사용 한도(DAILY_LIMIT_PER_USER)는 이름별로 따로 셈. 한 사람만 막으려면 그 이름을 빼고 다시 실행
 * - Windows 한글 경로에서 wrangler 가 멈추는 문제를 피하려고 임시 폴더(영문 경로)에서 실행
 */
import { randomInt } from 'node:crypto';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import readline from 'node:readline/promises';

const WORKER = 'pinyin-ocr-relay';
const ALPHA = 'abcdefghjkmnpqrstuvwxyz23456789'; // 헷갈리는 글자(0·o·1·l·i) 뺌

const names = process.argv.slice(2).map((s) => s.trim()).filter(Boolean);
const bad = names.filter((n) => !/^[\p{L}\p{N}_-]{1,20}$/u.test(n));
if (!names.length || bad.length || new Set(names).size !== names.length || names.length > 30) {
  console.error('사용법: node scripts/set-passwords.mjs 이름1 이름2 …');
  console.error('  이름은 1~20자 글자·숫자·_·- 만, 서로 달라야 하고, 30명까지예요.');
  if (bad.length) console.error(`  쓸 수 없는 이름: ${bad.join(', ')}`);
  process.exit(1);
}

const makePassword = () =>
  Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => ALPHA[randomInt(ALPHA.length)]).join('')).join('-');
const entries = names.map((name) => ({ name, password: makePassword() }));

console.log('\n새 AI 비밀번호 (이 화면에만 나와요. 각자에게 따로 전해 주세요)\n');
for (const e of entries) console.log(`  ${e.name.padEnd(12)} ${e.password}`);
console.log('');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const answer = (await rl.question(`Cloudflare(${WORKER})에 저장할까요? 지금 있는 비밀번호는 모두 바뀌어요. (y/N) `)).trim().toLowerCase();
rl.close();
if (answer !== 'y' && answer !== 'yes') {
  console.log('저장하지 않았어요. 위 비밀번호는 쓰이지 않아요.');
  process.exit(0);
}

const value = entries.map((e) => `${e.name}:${e.password}`).join(',');
const child = spawn('npx', ['--yes', 'wrangler@4', 'secret', 'put', 'ACCESS_PASSWORDS', '--name', WORKER], {
  cwd: tmpdir(),
  stdio: ['pipe', 'inherit', 'inherit'],
  shell: process.platform === 'win32', // npx.cmd
});
child.stdin.end(value);
child.on('exit', (code) => {
  if (code === 0) console.log('\n저장했어요. 앱의 사진 → ✨ AI로 읽기에서 새 비밀번호를 넣으면 돼요 (저장된 예전 비밀번호는 "비밀번호 지우기" 후 다시 입력).');
  else console.error(`\n저장하지 못했어요 (wrangler 종료 코드 ${code}). 로그인이 필요하면 먼저 npx wrangler login 을 해 주세요.`);
  process.exit(code || 0);
});
