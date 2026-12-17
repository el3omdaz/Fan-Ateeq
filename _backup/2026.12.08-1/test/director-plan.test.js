// اختبارات دوال المخرج الصرفة: تطبيع الخطة، تطبيع مقترح التعديل، تطبيق التغييرات
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData } from './helpers/env.js';

const tmp = tempData();
const { normalizePlan, voiceFor } = await import('../server/director-plan.js');
const { normalizeProposal, diffRows } = await import('../server/director-chat.js');
const { applyChanges, boardPrompt, boardSig, voiceSig, needsBoard } = await import('../server/director-core.js');
test.after(() => tmp.cleanup());

const opts = { voiceGender: 'female' };

test('الخطة: كل مشهد يحمل وصف لوحته وحركة الكاميرا أياً كان مصدر بدايته', () => {
  const plan = normalizePlan(
    {
      title: 'ت', cast: [{ name: 'سارة', gender: 'female' }],
      shots: [
        { title: 'أ', start: { from: 'ref', index: 1, prompt: 'frame A' }, camera: 'قريبة', prompt: 'video A', duration: 5 },
        { title: 'ب', start: { from: 'previous', prompt: 'frame B' }, prompt: 'video B', duration: 40, kind: 'talking', dialogue: { speaker: 'سارة', text: 'هلا' } },
        { title: 'ج', start: { from: 'generate', prompt: 'frame C' }, prompt: 'video C', duration: 1 },
      ],
    },
    2,
    opts
  );
  assert.deepEqual(plan.shots.map((s) => s.frame), ['frame A', 'frame B', 'frame C']);
  assert.equal(plan.shots[0].camera, 'قريبة');
  assert.deepEqual(plan.shots[0].start, { from: 'ref', index: 1 });
  assert.deepEqual(plan.shots[1].start, { from: 'previous' });
  assert.deepEqual(plan.shots[2].start, { from: 'generate', prompt: 'frame C' });
  // المدة تُحصر بين 3 و 15 ثانية
  assert.deepEqual(plan.shots.map((s) => s.duration), [5, 15, 3]);
  assert.equal(plan.shots[1].kind, 'talking');
  assert.equal(plan.shots[1].dialogue.voice, voiceFor(plan.cast, 'سارة'));
});

test('الخطة: مراجع غير صالحة تُصحَّح ولا تُكسر', () => {
  const plan = normalizePlan(
    {
      shots: [
        { start: { from: 'previous' }, prompt: 'x' }, // «السابق» غير مسموح لأول مشهد
        { start: { from: 'ref', index: 9 }, prompt: 'y', end: { index: 7 } }, // صورة غير موجودة
        { kind: 'talking', prompt: 'z' }, // كلام بلا حوار ⇒ حركة
      ],
      endcard: { index: 5, text: 'خاتمة' },
    },
    1,
    opts
  );
  assert.deepEqual(plan.shots[0].start, { from: 'ref', index: 1 });
  assert.equal(plan.shots[1].start.from, 'generate');
  assert.equal(plan.shots[1].end, null);
  assert.equal(plan.shots[2].kind, 'action');
  assert.deepEqual(plan.endcard, { index: null, text: 'خاتمة' });
  assert.equal(plan.cast[0].gender, 'female');
});

const production = () => ({
  aspect: '16:9', dialect: 'سعودية', refs: [{ value: '/uploads/a.png' }, { value: '/uploads/b.png' }], cast: [{ name: 'سارة', gender: 'female' }, { name: 'فهد', gender: 'male' }],
  shots: [
    { id: 's1', title: 'افتتاح', summary: 'وصف', camera: 'ثابتة', kind: 'action', start: { from: 'ref', index: 1 }, end: null, frame: 'old frame', prompt: 'old prompt', duration: 5, dialogue: null },
    { id: 's2', title: 'كلام', summary: 'وصف', camera: '', kind: 'talking', start: { from: 'generate', prompt: 'old frame 2' }, end: null, frame: 'old frame 2', prompt: 'p2', duration: 6, dialogue: { speaker: 'سارة', text: 'هلا والله', direction: 'warm', voice: 'shimmer' } },
  ],
});

test('المقترح: يبقى فقط ما تغيّر فعلاً وبقيم صالحة', () => {
  const p = production();
  const prop = normalizeProposal(
    { summary: 'تعديل', changes: { title: 'افتتاح', prompt: '  new prompt ', duration: 99, kind: 'talking', start: { from: 'previous' }, end: { index: 2 }, frame: 'old frame', bogus: 1 }, redo: { video: 1 } },
    p,
    0
  );
  assert.deepEqual(Object.keys(prop.changes).sort(), ['duration', 'end', 'prompt']);
  assert.equal(prop.changes.prompt, 'new prompt');
  assert.equal(prop.changes.duration, 15);
  assert.deepEqual(prop.changes.end, { from: 'ref', index: 2 });
  assert.deepEqual(prop.redo, { board: false, video: true });
  // «السابق» مرفوض للمشهد الأول، و«كلام للكاميرا» مرفوض بلا حوار
  assert.ok(!('start' in prop.changes) && !('kind' in prop.changes));
  assert.deepEqual(prop.diff.map((d) => d.key), ['prompt', 'duration', 'end']);
});

test('المقترح: لا تغيير ولا إعادة ⇒ لا مقترح', () => {
  const p = production();
  assert.equal(normalizeProposal({ changes: { title: 'افتتاح', duration: 5 }, redo: {} }, p, 0), null);
  assert.equal(normalizeProposal(null, p, 0), null);
  assert.equal(normalizeProposal({ changes: { end: { index: 44 } } }, p, 0), null);
});

test('المقترح: إعادة بلا تغيير (لقطة جديدة أو لوحة جديدة) مقبولة', () => {
  const prop = normalizeProposal({ changes: {}, redo: { board: true } }, production(), 1);
  assert.deepEqual(prop.changes, {});
  assert.equal(prop.redo.board, true);
  assert.ok(prop.summary);
});

test('المقترح: تغيير الحوار يحفظ صوت المتكلم نفسه ويعطي المتكلم الجديد صوته', () => {
  const p = production();
  const same = normalizeProposal({ changes: { dialogue: { text: 'جملة جديدة' } } }, p, 1);
  assert.deepEqual(same.changes.dialogue, { speaker: 'سارة', text: 'جملة جديدة', direction: 'warm', voice: 'shimmer' });
  const other = normalizeProposal({ changes: { dialogue: { speaker: 'فهد', text: 'يا هلا', direction: 'calm' } } }, p, 1);
  assert.equal(other.changes.dialogue.voice, voiceFor(p.cast, 'فهد'));
  // حذف الحوار من مشهد «كلام للكاميرا» يحوّله إلى حركة
  const removed = normalizeProposal({ changes: { dialogue: null } }, p, 1);
  assert.equal(removed.changes.dialogue, null);
  assert.equal(removed.changes.kind, 'action');
  // حوار فارغ لا يحذف الحوار القائم
  assert.equal(normalizeProposal({ changes: { dialogue: { text: '  ' } } }, p, 1), null);
});

test('تطبيق التغييرات: وصف اللوحة يتبعه وصف صورة البداية، والبصمات تتغير بما يخصها فقط', () => {
  const p = production();
  const shot = p.shots[1];
  const before = { board: boardSig(p, shot), voice: voiceSig(p, shot) };
  applyChanges(shot, { prompt: 'new video prompt', duration: 7 });
  assert.equal(boardSig(p, shot), before.board);
  assert.equal(voiceSig(p, shot), before.voice);
  applyChanges(shot, { frame: 'brand new frame' });
  assert.equal(boardPrompt(shot), 'brand new frame');
  assert.deepEqual(shot.start, { from: 'generate', prompt: 'brand new frame' });
  assert.notEqual(boardSig(p, shot), before.board);
  applyChanges(shot, { dialogue: null });
  assert.equal(shot.kind, 'action');
  assert.equal(voiceSig(p, shot), '');
  // التحويل إلى «تُرسم لوحة» من صورة العميل يأخذ وصف اللوحة المحفوظ
  const first = p.shots[0];
  assert.equal(needsBoard(first), false);
  applyChanges(first, { start: { from: 'generate' } });
  assert.deepEqual(first.start, { from: 'generate', prompt: 'old frame' });
  assert.equal(needsBoard(first), true);
});

test('صفوف المقارنة: نصوص عربية مفهومة قبل وبعد', () => {
  const p = production();
  const rows = diffRows(p.shots[0], { start: { from: 'generate' }, duration: 8, dialogue: { text: 'هلا', direction: '' }, kind: 'talking' });
  const by = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.equal(by.start.before, 'صورتك 1');
  assert.equal(by.start.after, 'لوحة تُرسم');
  assert.equal(by.duration.after, '8 ث');
  assert.equal(by.dialogue.before, 'بدون كلام');
  assert.equal(by.dialogue.after, '«هلا»');
  assert.equal(by.kind.after, 'كلام للكاميرا');
});
