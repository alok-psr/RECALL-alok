# Recall CPU baseline

From the repository root with the backend dependencies active, run:

```sh
python scripts/benchmark_recall.py --files 110
```

The harness uses disposable synthetic images, scanned and embedded-text PDFs, and
nested files. It records cold and repeat indexing time and top-three hits and
latency for 15 fixed text searches. It never uses the bundled index or personal
files. To assess visual ranking, use a separate labeled real-world image set;
the generated text corpus is not a proxy for visual quality.
