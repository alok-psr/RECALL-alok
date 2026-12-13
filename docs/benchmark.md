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

## Recorded run (Debian Linux cloud CPU)

| Metric | Baseline | Revamp |
|---|---:|---:|
| Cold indexing | 17.277 s | 15.061 s |
| Repeat indexing | 16.503 s | 0.003 s |
| Expected file in top 3 | 10/15 | 15/15 |
| Median text lookup | 0.052 ms | 0.180 ms |
| p95 text lookup | 0.346 ms | 0.528 ms |

One run of each build, using the same 110-file fixture and no visual embedding.
The new ranker adds a small lookup cost here, while the index avoids re-OCR on
repeat. These are database-layer text times, not browser end-to-end timings or
a claim about visual accuracy on personal photos.

For a quick backend smoke test, run the unittest suite listed in the README.
Its test client covers folder registration, preview resolution, missing files,
folder scoping, index job errors, incremental cleanup and ranking independently
of the optional model download.
