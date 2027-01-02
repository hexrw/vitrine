# Answers of GitHub and Jira for the tickets board

Written by hand in the shapes the two document, with invented names; nothing here was taken from a real account. `tests/ticket-board.test.ts` answers the board's requests with them.

- `github-*.json`: GraphQL `repository { issues }` (docs.github.com, GraphQL reference: `Repository.issues`, `IssueConnection`, `Issue`), two pages of open issues, the closed ones, an answer with an error beside its data, and a repository the login cannot see.
- `jira-*.json`: `GET /rest/api/3/search/jql` (developer.atlassian.com, Jira Cloud REST v3: `SearchAndReconcileResults`), two pages of unfinished issues (`nextPageToken` only on the first), the finished ones, and a filter Jira refuses.
- `github-linked*.json`, `github-project-*.json`, `github-no-right.json`: the GitHub Projects linked to a repository, two pages of the items of one (an issue of another repository, a draft, a pull request, one archived and one the login may not see among them), a number nobody has, and the refusal of a login without the right to read Projects (GraphQL reference: `Repository.projectsV2`, `ProjectV2`, `ProjectV2Item`, `ProjectV2SingleSelectField`). `tests/ticket-board-project.test.ts` reads them.
- `gitlab-*.json`: `GET /api/v4/projects/:id/issues` (docs.gitlab.com, Issues API): two pages of open issues, and the closed ones. `tests/ticket-board-gitlab.test.ts` reads them.
