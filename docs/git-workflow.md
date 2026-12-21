# Git workflow

- `development` is the integration branch and is intended to become the
  repository's default branch after its first push.
- Create a short-lived branch for each change and open a pull request targeting
  `development`.
- Merge only after the `Validate workspace` CI job passes.
- Configure GitHub branch protection for `development` to require pull requests
  and the `Validate workspace` status check. Keep direct pushes disabled after
  the initial branch setup.
- The first project commit is pushed directly to `development` because it
  creates the branch; set it as the default branch in GitHub afterward.
