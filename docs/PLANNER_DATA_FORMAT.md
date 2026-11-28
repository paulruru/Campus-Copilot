# Planner data format

The planner imports a reviewed JSON file with schema version `1`. It is deliberately structured: the solver never guesses timetable sessions, course eligibility, prerequisite status, course-component relationships, or the student's curriculum version.

The preferred path is the local index created by `pnpm curricula:index`, then read-only collection from Meine Prüfungsleistungen and LV Anmeldung. Curriculum rows supply requirements and semester recommendations; only the authenticated offering page supplies current groups and class times. Exact positive result IDs or unique exact result-title matches in the selected curriculum are treated as completed; other result IDs stay review candidates.

## Top-level fields

- `programme`, `curriculumVersion`, and `semester` identify the applicable academic data.
- `passedCourseIds` holds IDs read from positive result rows. These are review candidates only and are never used to remove a course from the plan.
- `completedCourseIds` includes only course IDs confirmed to satisfy the selected curriculum and version. Review each positive result against that curriculum before moving it into this field. Failed, preparatory, supplementary, and uncertain achievements should be left out pending verification.
- `registeredCourseIds` lists current registrations. Include the corresponding course in `courses` with its actual registered group and sessions so the solver can account for it.
- `courses` contains at most 24 relevant curriculum components for one solve, not the full catalogue.
- `preferences` contains optional strict and flexible constraints.

## Course component fields

Every course object has:

- `courseId`, `title`, `courseType`, and `ects` copied from the official applicable curriculum/offering.
- `required: true` for a mandatory component that must be included.
- `groups`: actual schedule group choices. One course with several `groups` lets the optimizer choose one timetable group.
- `recommendedSemester`: a source-supported study-plan semester number, when present.
- `track`: `major` or `minor` for a source-labelled DMCC track. These labels remain separate; do not convert them into alternatives.
- `registrationEligibility`: `eligible`, `ineligible`, or `unknown`.
- `prerequisiteStatus`: `met`, `unmet`, or `unknown`.
- `source`: evidence such as the public page/document, observation date, and whether the data has been reviewed.

Use `choiceGroup` and `choiceRequired: true` when different course IDs are alternative ways to satisfy one required component. For example, a mandatory lecture is one ordinary required course component, and its alternative exercise IDs share one `choiceGroup`. The optimizer selects one of those alternatives. If the curriculum requires both a lecture and an exercise, represent them as separate required components.

Each group contains actual session dates/times:

```json
{
  "groupId": "the official group identifier",
  "sessions": [
    {
      "id": "a stable local row identifier",
      "weekdays": [0],
      "startDate": "2027-03-01",
      "endDate": "2027-06-30",
      "start": "10:00",
      "end": "12:00"
    }
  ]
}
```

Weekdays use Monday `0` through Sunday `6`. For block or irregular courses, use `dates` with exact ISO dates. Every meeting must be represented; do not convert an irregular block course into a weekly meeting.

## Preferences

Supported fields include `hardDaysOff`, strict `earliestStart`/`latestEnd`, `unavailable` time blocks, flexible `preferredDaysOff`, flexible `preferredEarliestStart`/`preferredLatestEnd`, `preferredGroupIds`, `requiredCourseIds`, `excludedCourseIds`, `targetEcts`, `minimizeCampusDays`, and `minimizeGaps`.

The planner also parses common English, German, and Russian preferences from the chat request. Explicit statements such as “I cannot attend on Wednesday” become a hard constraint; “I would prefer Wednesday free” stays flexible. When uncertain, review the resulting schedule and notes before relying on it.

The file under `templates/` is only a blank starter. Add verified academic information before using it. The shipped synthetic fixture is not AAU data and must not be copied as a real plan.
