# Dependencies between modules

We use these definitions whenever we plan a larger change.

**Module.** Every `.py` file below `heatgrid/`, by its dotted name. An `__init__.py` has the name of its package:
`heatgrid/storage/__init__.py` is `heatgrid.storage`. Tests are not modules.

**Depends directly on.** Module A depends directly on module B when

- an import statement in A names B. `from X import y` names `X.y` if that is a module, and `X` otherwise.
  Where the statement stands does not matter: an import inside a function counts.
- or A loads B by a name from a configuration file. `heatgrid.jobs.runner` depends directly on every module
  that `config/jobs.json` lists.

**What does not count.**

- Imports that only run for type checkers (`if TYPE_CHECKING:`).
- That Python also runs the `__init__.py` of a package when a module inside it is imported. Only the module that
  the statement names counts.

**Affected by B.** A module is affected directly if it depends directly on B. It is affected indirectly if it
does not, but depends on another affected module. A script of `pyproject.toml` or a job of `config/jobs.json` is
affected if its module is affected.
