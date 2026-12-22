# Diagrams

| File | What it shows |
|---|---|
| `make_pipeline.py` | Writes both draw.io sources; edit the layout here |
| `pipeline.drawio`, `pipeline.svg` | The pipeline, two columns wide (README and the results page on wide screens) |
| `pipeline-vertical.drawio`, `pipeline-vertical.svg` | The same pipeline stacked for phones |

Both exports are light themed on an opaque white background, so they read in GitHub's dark mode too. Rebuild them after a change:

```bash
python docs/diagrams/make_pipeline.py
for n in pipeline pipeline-vertical; do
  drawio -x -f svg --theme light -b 10 -o docs/diagrams/$n.svg docs/diagrams/$n.drawio
  cp docs/diagrams/$n.svg web/
done
```

Shapes come from draw.io's built-in general library (Apache 2.0).
