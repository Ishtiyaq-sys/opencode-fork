# Data engineering & analytics (`data`)

Static snapshot. Live provider status: `keel playbook data` or `keel capabilities --domain data`.

## Procedure
1. State data provenance, units and assumptions; check schema, nulls, join cardinality (`keel check data FILE --opt key=id`).
2. Recompute reported numbers independently; make charts readable (labels, units, axis start).
3. Fixed random seeds; reproducible script saved.

## Providers
- `cli/python-science`: pandas/numpy/scipy/matplotlib
- `recipe/python-script`: run analysis
- `workflow/data-analysis`: analysis+check
- `duckdb (Keel tools venv)`: local SQL
- `polars`: dataframes
- `skill/academic-plotting`: publication figures

## Verify with
`keel check data`, `keel check xlsx`, `keel check image`

## Needs the user's go-ahead
sharing private data externally
