import React from 'react';
import { useSearchParams } from 'react-router-dom';
import SingleMatchRoom from './SingleMatchRoom';
import SingleMatchRoomLocal from './SingleMatchRoomLocal';

export default function SingleMatchRoomRouter({ user }) {
  const [searchParams] = useSearchParams();
  const playMode = searchParams.get('playMode');

  if (playMode === 'local') {
    return <SingleMatchRoomLocal user={user} />;
  }

  return <SingleMatchRoom user={user} />;
}
