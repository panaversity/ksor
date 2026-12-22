---
"@panaversity/ksor": patch
---

**A quiz can say why each wrong option is wrong.** `reasons` gives one line per wrong option, and a reader who chose it sees that line first, then the explanation.

**A question can have several right options.** Write `answer: [0, 2]`. The page says how many to choose, and only the whole set is right. The checks that stop a quiz being passed by guessing apply to these questions too.

Existing quizzes work unchanged. Existing projects get both with `ksor migrate --write-site`.
