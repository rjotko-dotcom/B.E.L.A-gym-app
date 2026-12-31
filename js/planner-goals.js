/* The Planner's Goals and Year views (18.0). Stub. */
(function () {
  'use strict';
  function create() {
    const none = () => '';
    return { goalsHTML: none, wireGoals() {}, goalsScene: () => ({ steps: [], pct: 0, reached: false }), yearHTML: none, wireYear() {}, yearScene: () => ({ year: 2027, months: [], today: null }) };
  }
  window.BelaPlannerGoals = { create };
})();
