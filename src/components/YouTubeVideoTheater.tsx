import React, { useState, useEffect } from 'react';
import { GalleryItem, MediaCommentItem, MediaEngagementItem } from '../types';
import { 
  X, ThumbsUp, MessageSquare, Share2, Eye, 
  Calendar, Send, Play, Check, AlertCircle
} from 'lucide-react';
import { extractYouTubeId, getYouTubeEmbedUrl, resolveMediaThumbnail, fetchYouTubeMetadata, YOUTUBE_PLACEHOLDER_THUMBNAIL } from '../utils/youtube';
import { addMediaComment, recordMediaView, toggleMediaLike } from '../utils/apiSync';
import { PersistentImg, PersistentVideo } from './PersistentMedia';

interface Props {
  video: GalleryItem;
  allVideos: GalleryItem[];
  onSelectVideo: (item: GalleryItem) => void;
  onClose: () => void;
  onEngagementChange?: (item: MediaEngagementItem) => void;
}

export const YouTubeVideoTheater: React.FC<Props> = ({ 
  video, 
  allVideos, 
  onSelectVideo, 
  onClose,
  onEngagementChange,
}) => {
  const youtubeId = extractYouTubeId(video.videoUrl);
  const embedUrl = youtubeId ? getYouTubeEmbedUrl(youtubeId, true) : '';

  const [ytTitle, setYtTitle] = useState<string>(video.youtubeTitle || '');
  const [isPlaying, setIsPlaying] = useState<boolean>(true);

  const [viewsCount, setViewsCount] = useState<number>(0);
  const [hasLiked, setHasLiked] = useState<boolean>(false);
  const [likesCount, setLikesCount] = useState<number>(0);
  const [comments, setComments] = useState<MediaCommentItem[]>([]);
  const [copied, setCopied] = useState(false);
  const [actionError, setActionError] = useState('');

  // New comment inputs
  const [authorName, setAuthorName] = useState('');
  const [wardName, setWardName] = useState('Yabo/Shagari Constituent');
  const [commentText, setCommentText] = useState('');
  const [postingComment, setPostingComment] = useState(false);

  // Sync views, likes, comments from backend whenever video changes
  useEffect(() => {
    let active = true;
    setIsPlaying(true);
    setActionError('');

    try {
      setHasLiked(sessionStorage.getItem(`danmaje_liked_${video.id}`) === 'true');
    } catch {
      setHasLiked(false);
    }

    recordMediaView(video.id)
      .then((item) => {
        if (!active) return;
        setViewsCount(item.views);
        setLikesCount(item.likes);
        setComments(Array.isArray(item.comments) ? item.comments : []);
        onEngagementChange?.(item);
      })
      .catch((err) => {
        if (!active) return;
        setActionError(err instanceof Error ? err.message : 'Unable to load video metrics from backend.');
      });

    if (video.videoUrl && extractYouTubeId(video.videoUrl)) {
      fetchYouTubeMetadata(video.videoUrl).then(meta => {
        if (active && meta && meta.title) {
          setYtTitle(meta.title);
        }
      });
    } else {
      setYtTitle('');
    }

    return () => {
      active = false;
    };
  }, [video.id, video.videoUrl]);

  // Handle Like click via backend
  const handleToggleLike = async () => {
    const nextAction = hasLiked ? 'unlike' : 'like';
    setActionError('');
    try {
      const updated = await toggleMediaLike(video.id, nextAction);
      setHasLiked(!hasLiked);
      setLikesCount(updated.likes);
      setViewsCount(updated.views);
      setComments(Array.isArray(updated.comments) ? updated.comments : comments);
      try {
        sessionStorage.setItem(`danmaje_liked_${video.id}`, (!hasLiked).toString());
      } catch {
        // SessionStorage unavailable
      }
      onEngagementChange?.(updated);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save video like.');
    }
  };

  // Handle Comment Submission via backend
  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim() || postingComment) return;
    setPostingComment(true);
    setActionError('');
    try {
      const updated = await addMediaComment(video.id, {
        author: authorName.trim() || 'Constituent Observer',
        ward: wardName.trim() || 'Yabo / Shagari',
        text: commentText.trim(),
      });
      setComments(Array.isArray(updated.comments) ? updated.comments : []);
      setViewsCount(updated.views);
      setLikesCount(updated.likes);
      setCommentText('');
      onEngagementChange?.(updated);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to post comment to backend.');
    } finally {
      setPostingComment(false);
    }
  };

  // Handle Share link
  const handleShare = () => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(video.videoUrl || window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  const currentDisplayThumbnail = resolveMediaThumbnail(video);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/90 backdrop-blur-md animate-fadeIn overflow-y-auto">
      <div className="bg-[#0B1E17] text-white w-full max-w-5xl rounded-3xl shadow-2xl overflow-hidden border border-[#C6A15B]/50 my-auto flex flex-col max-h-[96vh]">
        {/* Top Header Bar */}
        <div className="p-3.5 sm:p-4 flex items-center justify-between border-b border-white/10 bg-[#071913]">
          <div className="flex items-center gap-2.5 truncate">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse"></span>
            <span className="text-xs font-bold uppercase tracking-wider text-[#D4AF37]">
              Official Broadcast • Green Chamber Player
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleShare}
              className="bg-[#0A261E] hover:bg-[#103C2E] text-[#D4AF37] border border-[#C6A15B]/60 px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-sm cursor-pointer"
              title="Share video"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Share2 className="w-3.5 h-3.5 text-[#D4AF37]" />}
              <span>{copied ? 'LINK COPIED!' : 'SHARE'}</span>
            </button>

            <button
              onClick={onClose}
              className="bg-rose-950/60 hover:bg-rose-900 text-rose-200 border border-rose-700/50 p-2 rounded-xl transition cursor-pointer shadow-sm"
              aria-label="Close video player"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Container */}
        <div className="overflow-y-auto flex-1 flex flex-col">
          {/* Main Video Screen Container - Plays ONLY inside website */}
          <div className="relative aspect-[16/9] w-full bg-black shadow-inner">
            {embedUrl && isPlaying ? (
              <iframe
                key={youtubeId}
                src={embedUrl}
                title={ytTitle || video.title}
                className="w-full h-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              ></iframe>
            ) : !embedUrl && video.videoUrl && isPlaying ? (
              <PersistentVideo
                key={video.videoUrl}
                src={video.videoUrl}
                poster={currentDisplayThumbnail}
                authRole="public"
                controls
                autoPlay
                playsInline
                className="w-full h-full object-contain bg-black"
              />
            ) : (
              <div 
                onClick={() => setIsPlaying(true)}
                className="relative w-full h-full group cursor-pointer overflow-hidden bg-black flex items-center justify-center"
              >
                <PersistentImg
                  src={currentDisplayThumbnail}
                  alt={video.title}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
                />
                <div className="absolute inset-0 bg-black/40 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                  <div className="w-20 h-20 rounded-full bg-[#D4AF37] text-[#09291F] flex items-center justify-center shadow-2xl group-hover:scale-110 transition-transform border-4 border-white/90">
                    <Play className="w-9 h-9 fill-current ml-1" />
                  </div>
                </div>
                <div className="absolute bottom-4 left-4 right-4 bg-gradient-to-t from-black/90 to-transparent p-4">
                  <p className="text-white font-bold text-sm sm:text-base line-clamp-1">{video.title}</p>
                  <p className="text-[#D4AF37] text-xs font-semibold">Click to Play Video</p>
                </div>
              </div>
            )}
          </div>

          {/* Video Metadata & Interactive Actions */}
          <div className="p-4 sm:p-6 bg-[#082219] border-b border-white/10 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg sm:text-2xl font-bold font-['Manrope'] text-white leading-tight">
                  {video.title}
                </h2>
                {ytTitle && ytTitle !== video.title && (
                  <p className="text-xs text-[#D4AF37] font-semibold mt-1">
                    YouTube Title: {ytTitle}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-3 text-xs text-stone-300 mt-1.5">
                  <span className="inline-flex items-center gap-1 text-[#D4AF37] font-semibold">
                    <Eye className="w-4 h-4" />
                    <span>{viewsCount.toLocaleString()} views</span>
                  </span>
                  <span>•</span>
                  <span className="inline-flex items-center gap-1 text-stone-400">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>{video.date}</span>
                  </span>
                  <span>•</span>
                  <span className="bg-[#103C2E] text-[#D4AF37] px-2 py-0.5 rounded text-[11px] font-bold border border-[#C6A15B]/30">
                    {video.category}
                  </span>
                </div>
              </div>

              {/* YouTube Action Bar: Like, Dislike, Share */}
              <div className="flex items-center gap-2">
                <button
                  onClick={handleToggleLike}
                  className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition shadow-sm cursor-pointer border ${
                    hasLiked 
                      ? 'bg-[#D4AF37] text-[#09291F] border-[#E5C16C] shadow-lg scale-105' 
                      : 'bg-[#0E3529] text-stone-100 hover:bg-[#154636] hover:text-[#D4AF37] border-[#C6A15B]/50'
                  }`}
                  aria-label="Like video"
                >
                  <ThumbsUp className={`w-4 h-4 ${hasLiked ? 'fill-current' : ''}`} />
                  <span>{likesCount.toLocaleString()}</span>
                </button>

                <button
                  onClick={handleShare}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-[#0E3529] hover:bg-[#154636] text-[#D4AF37] border border-[#C6A15B]/50 shadow-sm transition cursor-pointer"
                >
                  <Share2 className="w-4 h-4 text-[#D4AF37]" />
                  <span>SHARE</span>
                </button>
              </div>
            </div>

            {/* Description Box */}
            <div className="bg-[#051710] p-4 rounded-2xl border border-white/10 text-xs sm:text-sm text-stone-300 space-y-2">
              <div className="flex items-center justify-between text-[#D4AF37] font-bold text-xs">
                <span>Official Video Summary</span>
                <span>House of Representatives • 10th National Assembly</span>
              </div>
              <p className="leading-relaxed font-light">
                {video.description}
              </p>
            </div>
          </div>

          {/* Bottom Grid: Comments Section + Related Videos */}
          <div className="p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-8 bg-[#071D15]">
            {/* Left Col: Comments (lg:col-span-7) */}
            <div className="lg:col-span-7 space-y-5">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <div className="flex items-center gap-2">
                  <MessageSquare className="w-5 h-5 text-[#D4AF37]" />
                  <h3 className="font-['Manrope'] font-bold text-base text-white">
                    Citizen Comments & Feedback ({comments.length})
                  </h3>
                </div>
                <span className="text-[11px] text-stone-400">Public Constituency Forum</span>
              </div>

              {actionError && (
                <div className="p-3 rounded-xl bg-rose-950/70 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span>{actionError}</span>
                </div>
              )}

              {/* Add Comment Form */}
              <form onSubmit={handleAddComment} className="bg-[#0A261E] p-4 rounded-2xl border border-[#C6A15B]/30 space-y-3 shadow-md">
                <span className="text-xs font-bold text-[#D4AF37] block">
                  Add a Comment as a Constituent:
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Your Name (e.g., Aliyu Danladi)"
                    value={authorName}
                    onChange={(e) => setAuthorName(e.target.value)}
                    className="w-full bg-[#051710] text-white text-xs px-3 py-2 rounded-xl border border-white/15 focus:outline-none focus:border-[#D4AF37]"
                  />
                  <input
                    type="text"
                    placeholder="Ward / Community (e.g., Yabo Town / Shagari)"
                    value={wardName}
                    onChange={(e) => setWardName(e.target.value)}
                    className="w-full bg-[#051710] text-white text-xs px-3 py-2 rounded-xl border border-white/15 focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
                <textarea
                  rows={2}
                  placeholder="Share your thought or comment on this debate/project..."
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  required
                  className="w-full bg-[#051710] text-white text-xs p-3 rounded-xl border border-white/15 focus:outline-none focus:border-[#D4AF37] resize-none"
                ></textarea>
                <div className="flex justify-between items-center pt-1">
                  <span className="text-[11px] text-stone-400">Moderated official portal</span>
                  <button
                    type="submit"
                    disabled={postingComment}
                    className="bg-[#D4AF37] hover:bg-[#C6A15B] disabled:opacity-60 text-[#09291F] font-bold px-4 py-1.5 rounded-xl text-xs flex items-center gap-1.5 transition cursor-pointer shadow-md uppercase tracking-wider"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{postingComment ? 'POSTING...' : 'POST COMMENT'}</span>
                  </button>
                </div>
              </form>

              {/* Comments Feed */}
              <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                {comments.map((comm) => (
                  <div key={comm.id} className="bg-[#0A261E]/70 p-3.5 rounded-xl border border-white/10 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-full bg-[#D4AF37]/20 border border-[#D4AF37]/40 text-[#D4AF37] flex items-center justify-center font-bold text-[10px]">
                          {comm.author.charAt(0).toUpperCase()}
                        </div>
                        <span className="font-bold text-white">{comm.author}</span>
                        {comm.ward && (
                          <span className="text-[10px] bg-emerald-950 text-emerald-300 px-2 py-0.5 rounded border border-emerald-800">
                            {comm.ward}
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-stone-400">{comm.date}</span>
                    </div>
                    <p className="text-xs text-stone-300 leading-relaxed font-light pl-8">
                      {comm.text}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Right Col: Related Constituency Videos (lg:col-span-5) */}
            <div className="lg:col-span-5 space-y-4">
              <div className="flex items-center justify-between border-b border-white/10 pb-2">
                <h3 className="font-['Manrope'] font-bold text-sm sm:text-base text-white">
                  Other Speeches & Videos
                </h3>
                <span className="text-[11px] text-[#D4AF37]">Click to Play</span>
              </div>

              <div className="space-y-3">
                {allVideos.map((item) => {
                  const isCurrent = item.id === video.id;
                  const itemThumb = resolveMediaThumbnail(item);
                  return (
                    <div
                      key={item.id}
                      onClick={() => !isCurrent && onSelectVideo(item)}
                      className={`flex gap-3 p-2.5 rounded-xl border transition cursor-pointer ${
                        isCurrent 
                          ? 'bg-[#103C2E] border-[#D4AF37]/60 ring-1 ring-[#D4AF37]/50' 
                          : 'bg-[#0A261E] hover:bg-[#0E3529] border-white/10'
                      }`}
                    >
                      <div className="relative w-28 h-16 rounded-lg overflow-hidden shrink-0 bg-stone-900 border border-white/10">
                        <PersistentImg
                          src={itemThumb}
                          alt={item.title}
                          fallbackSrc={YOUTUBE_PLACEHOLDER_THUMBNAIL}
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                          <Play className="w-4 h-4 text-[#D4AF37] fill-current" />
                        </div>
                      </div>
                      <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                        <p className={`text-xs font-bold leading-tight line-clamp-2 ${isCurrent ? 'text-[#D4AF37]' : 'text-white'}`}>
                          {item.title}
                        </p>
                        <span className="text-[10px] text-stone-400">
                          {item.date} • {item.category}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
