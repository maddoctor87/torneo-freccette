import React from 'react';

export default function AuthCard({ title, error, children }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-100 px-4">
      <div className="w-full max-w-md bg-white rounded-lg shadow-md p-6">
        {title ? <h1 className="text-2xl font-semibold text-center mb-4">{title}</h1> : null}
        {error ? (
          <div className="mb-4 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        ) : null}
        {children}
      </div>
    </div>
  );
}
