import { useState } from 'react';
import { BookOpen, CheckCircle2, HelpCircle } from 'lucide-react';

const QUESTIONS = [
  {
    id: 'q1',
    prompt: '1. Solve for x: 3x + 7 = 22',
    options: ['x = 3', 'x = 5', 'x = 7', 'x = 15'],
    answer: 'x = 5',
  },
  {
    id: 'q2',
    prompt: '2. Which organelle is primarily responsible for producing ATP in eukaryotic cells?',
    options: ['Ribosome', 'Golgi apparatus', 'Mitochondrion', 'Lysosome'],
    answer: 'Mitochondrion',
  },
  {
    id: 'q3',
    prompt: '3. If a triangle has angles measuring 45° and 65°, what is the third angle?',
    options: ['60°', '70°', '80°', '90°'],
    answer: '70°',
  },
];

export function DemoActivityPage() {
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);

  const score = QUESTIONS.filter((q) => selected[q.id] === q.answer).length;

  return (
    <div className="min-h-dvh bg-slate-50 px-4 py-8 text-slate-900">
      <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-center gap-3 border-b border-slate-100 pb-5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700">
            <BookOpen className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-lg font-bold text-slate-900">Interactive Classroom Practice Worksheet</h1>
            <p className="text-xs text-slate-500">
              Click freely inside this embedded activity — iframe clicks will not trigger false tab-out alerts.
            </p>
          </div>
        </div>

        <div className="mt-6 space-y-6">
          {QUESTIONS.map((q) => {
            const current = selected[q.id];
            return (
              <fieldset key={q.id} className="rounded-xl border border-slate-200 bg-slate-50/50 p-4">
                <legend className="text-sm font-semibold text-slate-900">{q.prompt}</legend>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {q.options.map((opt) => {
                    const isPicked = current === opt;
                    const isCorrect = submitted && opt === q.answer;
                    const isWrong = submitted && isPicked && opt !== q.answer;
                    return (
                      <label
                        key={opt}
                        className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm font-medium transition ${
                          isCorrect
                            ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                            : isWrong
                            ? 'border-red-400 bg-red-50 text-red-900'
                            : isPicked
                            ? 'border-indigo-500 bg-indigo-50 text-indigo-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300'
                        }`}
                      >
                        <input
                          type="radio"
                          name={q.id}
                          value={opt}
                          checked={isPicked}
                          onChange={() => {
                            setSelected((prev) => ({ ...prev, [q.id]: opt }));
                            setSubmitted(false);
                          }}
                          className="accent-indigo-600"
                        />
                        <span>{opt}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5">
          {submitted ? (
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              Score: {score} / {QUESTIONS.length} correct!
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-xs text-slate-500">
              <HelpCircle className="h-4 w-4" aria-hidden="true" />
              Select an answer for each question, then click Check Answers.
            </div>
          )}

          <button
            type="button"
            onClick={() => setSubmitted(true)}
            className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
          >
            Check Answers
          </button>
        </div>
      </div>
    </div>
  );
}
