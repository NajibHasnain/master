import { searchVideos } from '../services/youtube.service.js';

export async function search(req, res) {
  const { prompt, pageToken } = req.body;
  const { results, nextPageToken } = await searchVideos(prompt, pageToken);
  res.json({ results, nextPageToken });
}
