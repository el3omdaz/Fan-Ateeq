// اختبارات مرحلة «فهم الطلب»: تطبيع رد المخرج، حدّ الأسئلة، والإنهاء بعد آخر جولة
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempData } from './helpers/env.js';

const tmp = tempData();
const { normalizeBrief, briefTurn, BRIEF_SYSTEM, MAX_ROUNDS } = await import('../server/director-brief.js');
const { PLAN_SYSTEM } = await import('../server/director-plan.js');
test.after(() => tmp.cleanup());

const msgs = [{ role: 'user', text: 'إعلان عطر' }];

test('الأسئلة: ثلاثة كحد أقصى وبخيارات نظيفة، وجاهزية مرفوضة ما دام فيه أسئلة', () => {
  const r = normalizeBrief(
    { reply: 'سؤال', ready: true, brief: 'x', questions: [{ q: 'أ', options: ['1', '2', '3', '4', '5'] }, 'ب', { q: '' }, { q: 'ج' }, { q: 'د' }] },
    msgs
  );
  assert.equal(r.questions.length, 3);
  assert.deepEqual(r.questions[0].options, ['1', '2', '3', '4']);
  assert.equal(r.questions[1].q, 'ب');
  assert.equal(r.ready, false);
  assert.equal(r.brief, '', 'لا يخرج نص طلب قبل الجاهزية');
});

test('الجاهزية: يحتفظ بالطلب المفصّل وبفهم المخرج، ويرجع لكلام العميل إن غاب النص', () => {
  const a = normalizeBrief({ ready: true, brief: 'طلب مفصّل', understood: { story: 'قصة', bogus: 'x' } }, msgs);
  assert.equal(a.ready, true);
  assert.equal(a.brief, 'طلب مفصّل');
  assert.equal(a.understood.story, 'قصة');
  assert.equal('bogus' in a.understood, false);
  const b = normalizeBrief({ ready: true }, [{ role: 'user', text: 'أ' }, { role: 'assistant', text: 'س' }, { role: 'user', text: 'ب' }]);
  assert.equal(b.brief, 'أ\nب');
});

test('آخر جولة: يُنهى النقاش حتى لو ظل المخرج يسأل', () => {
  const r = normalizeBrief({ ready: false, questions: [{ q: 'سؤال إضافي' }] }, msgs, { final: true });
  assert.equal(r.ready, true);
  assert.deepEqual(r.questions, []);
  assert.ok(r.brief);
});

test('ردود تالفة لا تكسر الواجهة', () => {
  for (const raw of [null, 'نص', [], { questions: 'x', understood: 5 }]) {
    const r = normalizeBrief(raw, msgs);
    assert.equal(r.ready, false);
    assert.ok(r.reply);
    assert.deepEqual(r.questions, []);
  }
});

test('الطلب: يرفض محادثة فارغة أو لا تنتهي برسالة العميل', async () => {
  await assert.rejects(briefTurn({ messages: [] }), /اكتب فكرة/);
  await assert.rejects(briefTurn({ messages: [{ role: 'assistant', text: 'مرحبا' }] }), /اكتب فكرة/);
});

test('الموجّهات: المقابلة تحدد الجولة الأخيرة، والتخطيط يلتزم بالتفاصيل المعتمدة', () => {
  const o = { dialect: 'كويتية', aspect: '9:16', duration: 20, quality: '720p', brand: '' };
  assert.match(BRIEF_SYSTEM({ ...o, final: true }), /LAST round/);
  assert.doesNotMatch(BRIEF_SYSTEM({ ...o, final: false }), /LAST round/);
  assert.ok(MAX_ROUNDS >= 2);
  assert.match(PLAN_SYSTEM({ dialect: 'كويتية', duration: 20, aspect: '9:16', brand: '' }), /CONFIRMED/);
});
