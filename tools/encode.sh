#!/usr/bin/env bash
# Turn a fulldome master (square, equidistant, zenith at the centre, front at the bottom) into the web copy the
# viewer plays: HEVC Main10 at SIZE², cut into equal segments that each stay under GitHub's 100 MB file limit.
# Every segment gets its own AAC track cut from the master's sound at the same frame, so picture and sound stay in
# sync across the hand-over. Also writes a poster frame. A keyframe every second (30 frames at 30 fps, closed
# GOPs): a seek decodes at most a second of frames, and fetches less, before it shows one.
#
# Why HEVC Main10 (2026-12-18, the owner: "if we can do an HEVC 10-bit at this size … I can just tell them to use
# Chrome"): scaled down 2:1 in 10 bits, the 8-bit master's gradients keep finer steps than 8 bits hold, and at
# about the same size as the H.264 copy it keeps the faint detail in the dark that H.264 crushed (test encodes of
# 0–70 s: H.264 two-pass 44.2 MB, HEVC Main10 CRF 20 45.8 MB). Chrome, Edge and Safari play it; Firefox doesn't.
# Quality-driven (CRF 20) with a VBV ceiling, so a busy segment can't outgrow the file limit.
#
#   tools/encode.sh [--h264] <master> <film-id> [size=2048] [video-kbit] [poster-seconds=middle]
#
#   video-kbit: HEVC: the VBV ceiling (default 9000: at most ~80 MB per 70 s); --h264 (the earlier copy, plays in
#   every browser): the two-pass average (default 6800)
#
# Run from the repository root. Writes films/<film-id>/<film-id>-NN.mp4 and poster.jpg, then prints the
# "duration" and "segments" fields to paste into films.json.
set -euo pipefail
codec=hevc
if [ "${1:-}" = --h264 ]; then codec=h264; shift; fi
src=$1 id=$2 size=${3:-2048} vk=${4:-$([ $codec = h264 ] && echo 6800 || echo 9000)}
out=films/$id
max_mb=95          # per file (GitHub refuses files over 100 MB)
seg_target=${SEG_TARGET:-75}      # seconds, at most; the film is cut into equal parts no longer than this
threads=${THREADS:-8}
ff() { nice -n 10 ffmpeg -hide_banner -v error -y "$@"; }

fps_frac=$(ffprobe -v error -select_streams v:0 -show_entries stream=r_frame_rate -of csv=p=0 "$src")
dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$src")
read -r frames seg_frames fps <<<"$(python3 -c "
from fractions import Fraction as F; import math
fps=F('$fps_frac'); frames=round(F('$dur')*fps); n=math.ceil(frames/(fps*$seg_target))
print(frames, math.ceil(frames/n), float(fps))")"
seg_s=$(python3 -c "print($seg_frames/$fps)")
echo "$src: $frames frames at $fps fps, segments of $seg_frames frames ($seg_s s)" >&2

work=$(mktemp -d "${TMPDIR:-/tmp}/dome-encode.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$out"
keys=(-force_key_frames "expr:gte(n,n_forced*$seg_frames)")   # (a keyframe at every segment start)
col=(-colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv)
if [ $codec = h264 ]; then
  vf="scale=$size:$size:flags=lanczos,format=yuv420p" tag=avc1
  x264=(-c:v libx264 -threads "$threads" -preset slow -profile:v high -level:v 5.1 -b:v "${vk}k"
        -maxrate "$((vk * 4 / 3))k" -bufsize "$((vk * 8 / 3))k" -g 30 "${keys[@]}" "${col[@]}")
  ff -hwaccel videotoolbox -i "$src" -an -vf "$vf" "${x264[@]}" -pass 1 -passlogfile "$work/x264" -f mp4 /dev/null
  ff -hwaccel videotoolbox -i "$src" -an -vf "$vf" "${x264[@]}" -pass 2 -passlogfile "$work/x264" "$work/video.mp4"
else
  # (10 bits before the scale, so the downscale's averages aren't rounded back to 8; closed GOPs and IDR keyframes,
  # so each segment decodes on its own)
  vf="format=yuv420p10le,scale=$size:$size:flags=lanczos" tag=hvc1
  ff -hwaccel videotoolbox -i "$src" -an -vf "$vf" -pix_fmt yuv420p10le -c:v libx265 -preset medium -crf 20 -profile:v main10 \
     -x265-params "pools=$threads:keyint=30:min-keyint=30:open-gop=0:vbv-maxrate=$vk:vbv-bufsize=$((vk * 2)):aq-mode=3:log-level=error" \
     -forced-idr 1 "${keys[@]}" "${col[@]}" "$work/video.mp4"
fi

# cut the picture at the forced keyframes (no re-encode), then give each part its own sound
ff -i "$work/video.mp4" -c copy -f segment -segment_frames "$(python3 -c "print(','.join(str(k*$seg_frames) for k in range(1, -(-$frames//$seg_frames))))")" \
   -reset_timestamps 1 "$work/v%02d.mp4"
rm -f "$out/$id"-??.mp4
json='' i=0
for v in "$work"/v??.mp4; do
  n=$(printf %02d "$i")
  start=$(python3 -c "print(round($i*$seg_frames/$fps, 6))")
  len=$(ffprobe -v error -count_packets -select_streams v:0 -show_entries stream=nb_read_packets -of csv=p=0 "$v")
  secs=$(python3 -c "print(round($len/$fps, 6))")
  ff -i "$v" -ss "$start" -t "$secs" -i "$src" -map 0:v -map 1:a:0 -c:v copy -tag:v $tag \
     -c:a aac -b:a 160k -ac 2 -ar 48000 -movflags +faststart "$out/$id-$n.mp4"
  mb=$(python3 -c "import os; print(round(os.path.getsize('$out/$id-$n.mp4')/1e6, 1))")
  echo "  $id-$n.mp4  start $start s  $len frames  $mb MB" >&2
  python3 -c "import sys; sys.exit(0 if $mb < $max_mb else 1)" || { echo "error: $id-$n.mp4 is $mb MB (max $max_mb): lower the video-kbit" >&2; exit 1; }
  json+="${json:+,}"$'\n'"    {\"src\": \"$out/$id-$n.mp4\", \"start\": $start, \"duration\": $secs}"
  i=$((i + 1))
done
poster=${5:-$(python3 -c "print($dur/2)")}
ff -ss "$poster" -i "$src" -frames:v 1 -vf "scale=1024:1024:flags=lanczos" -q:v 3 "$out/poster.jpg"
du -sh "$out" >&2
printf '  "duration": %s,\n  "segments": [%s\n  ]\n' "$(python3 -c "print(round($frames/$fps, 6))")" "$json"
