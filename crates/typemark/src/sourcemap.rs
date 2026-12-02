//! Where each byte of block content came from in the source text.
//!
//! Content is mostly runs of consecutive source bytes, one run per line, so
//! the map stores segments instead of one entry per byte.

/// The source of one content byte.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct MapEntry {
    /// Source offset of the byte.
    pub s: usize,
    /// Width in source bytes: 1 for a character byte, the line ending's length
    /// for an LF that stands for a line ending, and 0 for a space that stands
    /// for part of a tab.
    pub w: usize,
    /// The byte is an LF that stands for a line ending.
    pub nl: bool,
}

#[derive(Clone, Copy, Debug)]
struct Segment {
    /// Content index of the first byte.
    at: usize,
    /// Number of content bytes.
    count: usize,
    /// For a run, the source offset of the first byte, each later byte one
    /// further; otherwise the one entry every byte maps to.
    entry: MapEntry,
    run: bool,
}

/// A map from content byte indices to [`MapEntry`]s.
#[derive(Clone, Debug, Default)]
pub(crate) struct SourceMap {
    segments: Vec<Segment>,
    len: usize,
}

impl SourceMap {
    /// A map of `count` bytes copied from consecutive source bytes at `s`.
    pub fn run(s: usize, count: usize) -> SourceMap {
        let mut m = SourceMap::default();
        m.push_run(s, count);
        m
    }

    /// Appends `count` bytes taken from consecutive source bytes at `s`.
    pub fn push_run(&mut self, s: usize, count: usize) {
        if count == 0 {
            return;
        }
        if let Some(last) = self.segments.last_mut() {
            if last.run && last.entry.s + last.count == s {
                last.count += count;
                self.len += count;
                return;
            }
        }
        self.segments.push(Segment {
            at: self.len,
            count,
            entry: MapEntry { s, w: 1, nl: false },
            run: true,
        });
        self.len += count;
    }

    /// Appends `count` bytes that all map to `entry`.
    pub fn push_repeated(&mut self, entry: MapEntry, count: usize) {
        if count == 0 {
            return;
        }
        self.segments.push(Segment {
            at: self.len,
            count,
            entry,
            run: false,
        });
        self.len += count;
    }

    /// The number of content bytes.
    pub fn len(&self) -> usize {
        self.len
    }

    fn segment(&self, i: usize) -> Option<usize> {
        if i >= self.len {
            return None;
        }
        Some(self.segments.partition_point(|seg| seg.at <= i) - 1)
    }

    /// The source of content byte `i`.
    pub fn get(&self, i: usize) -> Option<MapEntry> {
        let seg = self.segments[self.segment(i)?];
        Some(if seg.run {
            MapEntry {
                s: seg.entry.s + (i - seg.at),
                ..seg.entry
            }
        } else {
            seg.entry
        })
    }

    /// The source of the last content byte.
    pub fn last(&self) -> Option<MapEntry> {
        self.len.checked_sub(1).and_then(|i| self.get(i))
    }

    /// The map of the content from byte `from` on, indexed from 0.
    pub fn tail(&self, from: usize) -> SourceMap {
        let mut out = SourceMap::default();
        let Some(first) = self.segment(from) else {
            return out;
        };
        for (k, seg) in self.segments[first..].iter().enumerate() {
            let skip = if k == 0 { from - seg.at } else { 0 };
            let count = seg.count - skip;
            if seg.run {
                out.push_run(seg.entry.s + skip, count);
            } else {
                out.push_repeated(seg.entry, count);
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_runs_and_repeats() {
        let mut m = SourceMap::default();
        m.push_repeated(
            MapEntry {
                s: 4,
                w: 0,
                nl: false,
            },
            2,
        );
        m.push_run(5, 3);
        m.push_run(8, 1);
        m.push_repeated(
            MapEntry {
                s: 9,
                w: 2,
                nl: true,
            },
            1,
        );
        assert_eq!(m.len(), 7);
        assert_eq!(
            m.get(1),
            Some(MapEntry {
                s: 4,
                w: 0,
                nl: false
            })
        );
        assert_eq!(
            m.get(5),
            Some(MapEntry {
                s: 8,
                w: 1,
                nl: false
            })
        );
        assert_eq!(
            m.get(6),
            Some(MapEntry {
                s: 9,
                w: 2,
                nl: true
            })
        );
        assert_eq!(m.get(7), None);
        let t = m.tail(3);
        assert_eq!(t.len(), 4);
        assert_eq!(
            t.get(0),
            Some(MapEntry {
                s: 6,
                w: 1,
                nl: false
            })
        );
        assert_eq!(
            t.last(),
            Some(MapEntry {
                s: 9,
                w: 2,
                nl: true
            })
        );
        assert_eq!(m.tail(7).len(), 0);
    }
}
