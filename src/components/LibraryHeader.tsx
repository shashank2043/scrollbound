'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Scroll, Menu, Plus, BookOpen, Globe } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { isAdmin } from '../lib/admin';
import { ProfileModal } from './ProfileModal';
import { SidebarMenu } from './SidebarMenu';

interface LibraryHeaderProps {
  onAddBook: () => void;
  onOpenSettings: () => void;
  onOpenSyncSettings: () => void;
  onOpenBackup: () => void;
  activeTab?: 'personal' | 'public';
  onTabChange?: (tab: 'personal' | 'public') => void;
  publicCount?: number;
  personalCount?: number;
}

export function LibraryHeader({
  onAddBook,
  onOpenSettings,
  onOpenSyncSettings,
  onOpenBackup,
  activeTab = 'personal',
  onTabChange,
  publicCount,
  personalCount,
}: LibraryHeaderProps) {
  const { user, openAuthModal } = useAuth();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const userIsAdmin = isAdmin(user?.email);

  return (
    <>
      <header className="border-b border-black/10 dark:border-white/10 px-3 sm:px-8 py-2.5 sm:py-3.5 transition-colors w-full max-w-full overflow-x-hidden">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2 sm:gap-4 w-full min-w-0">
          {/* Left: Sidebar Menu Trigger & Brand */}
          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 shrink-0">
            <button
              type="button"
              onClick={() => setIsSidebarOpen(true)}
              className="p-1.5 sm:p-2 -ml-1 rounded-xl border border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5 active:scale-95 transition text-gray-700 dark:text-gray-200 cursor-pointer"
              title="Open sidebar menu"
              aria-label="Open sidebar menu"
            >
              <Menu className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>

            <Link href="/" className="flex items-center gap-2 sm:gap-2.5 group">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center shadow-sm border border-black/10 dark:border-white/10 shrink-0 text-blue-600 dark:text-blue-400 group-hover:scale-105 transition">
                <Scroll className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
              </div>
              <div className="min-w-0 hidden sm:block">
                <h1 className="text-sm sm:text-xl font-bold tracking-tight font-serif truncate">
                  Scrollbound
                </h1>
              </div>
            </Link>
          </div>

          {/* Center: Library Tabs (Personal vs Public) */}
          {onTabChange && (
            <div className="flex items-center p-1 rounded-xl bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 text-xs font-medium">
              <button
                type="button"
                onClick={() => onTabChange('personal')}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg transition touch-manipulation cursor-pointer ${
                  activeTab === 'personal'
                    ? 'bg-blue-600 text-white shadow-sm font-semibold'
                    : 'opacity-70 hover:opacity-100'
                }`}
                aria-label="My Library"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>My Library</span>
                {personalCount !== undefined && (
                  <span
                    className={`ml-1 px-1.5 py-0.2 rounded-full text-[10px] ${
                      activeTab === 'personal'
                        ? 'bg-white/20 text-white'
                        : 'bg-black/10 dark:bg-white/10'
                    }`}
                  >
                    {personalCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => onTabChange('public')}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg transition touch-manipulation cursor-pointer ${
                  activeTab === 'public'
                    ? 'bg-blue-600 text-white shadow-sm font-semibold'
                    : 'opacity-70 hover:opacity-100'
                }`}
                aria-label="Public Library"
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Public Library</span>
                {publicCount !== undefined && (
                  <span
                    className={`ml-1 px-1.5 py-0.2 rounded-full text-[10px] ${
                      activeTab === 'public'
                        ? 'bg-white/20 text-white'
                        : 'bg-black/10 dark:bg-white/10'
                    }`}
                  >
                    {publicCount}
                  </span>
                )}
              </button>
            </div>
          )}

          {/* Right: Primary Action & Account Avatar */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* Add Book Button */}
            <button
              onClick={onAddBook}
              className="px-2.5 py-1.5 sm:px-3 sm:py-2 text-xs sm:text-sm font-semibold rounded-xl text-white transition shadow-sm hover:shadow active:scale-95 flex items-center gap-1 sm:gap-1.5 shrink-0"
              style={{ backgroundColor: 'var(--sb-accent, #2563eb)' }}
              title={activeTab === 'public' && userIsAdmin ? 'Add Book to Public Library' : 'Add a new PDF novel'}
              aria-label="Add a new PDF novel"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">
                {activeTab === 'public' && userIsAdmin ? 'Add Public Book' : 'Add Book'}
              </span>
            </button>

            {/* User Profile Avatar / Sign In */}
            {user ? (
              <button
                type="button"
                onClick={() => setIsSidebarOpen(true)}
                className="p-1 sm:p-1.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 active:scale-95 transition cursor-pointer group"
                title="Account menu"
                aria-label="Account menu"
              >
                {user.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={user.image}
                    alt={user.name || user.email}
                    className="w-7 h-7 sm:w-8 sm:h-8 rounded-full object-cover border border-black/10 dark:border-white/10 shrink-0 group-hover:ring-2 group-hover:ring-blue-500/50 transition"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-blue-500/20 text-blue-600 dark:text-blue-400 font-bold flex items-center justify-center text-xs shrink-0 group-hover:ring-2 group-hover:ring-blue-500/50 transition">
                    {(user.name || user.email)[0].toUpperCase()}
                  </div>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="px-2.5 py-1.5 text-xs font-semibold rounded-xl border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/5 active:scale-95 transition"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Flyout Sidebar Menu */}
      <SidebarMenu
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        onOpenSettings={onOpenSettings}
        onOpenSyncSettings={onOpenSyncSettings}
        onOpenBackup={onOpenBackup}
        onOpenProfile={() => setIsProfileOpen(true)}
        onAddBook={onAddBook}
        activeTab={activeTab}
        onTabChange={onTabChange}
        personalCount={personalCount}
        publicCount={publicCount}
      />

      {/* Profile Details & Account Management Modal */}
      <ProfileModal
        isOpen={isProfileOpen}
        onClose={() => setIsProfileOpen(false)}
      />
    </>
  );
}
