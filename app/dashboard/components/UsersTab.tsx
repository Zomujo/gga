"use client";

import { FormEvent, useState } from "react";

interface DistrictOption {
  value: string;
  label: string;
}

interface UsersTabProps {
  districtOptions: DistrictOption[];
  onCreateAdmin: (input: {
    fullName: string;
    email: string;
    locationId: string;
  }) => Promise<string>;
}

export function UsersTab({ districtOptions, onCreateAdmin }: UsersTabProps) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [locationId, setLocationId] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generatedPassword, setGeneratedPassword] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreating(true);
    setError(null);
    setCopied(false);
    setGeneratedPassword(null);

    try {
      const password = await onCreateAdmin({
        fullName: fullName.trim(),
        email: email.trim(),
        locationId,
      });
      setGeneratedPassword(password);
      setFullName("");
      setEmail("");
      setLocationId("");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Failed to create admin user");
    } finally {
      setCreating(false);
    }
  };

  const handleCopyPassword = async () => {
    if (!generatedPassword) return;

    try {
      await navigator.clipboard.writeText(generatedPassword);
      setCopied(true);
    } catch {
      setError("Could not copy the password. Copy it manually before leaving this page.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="text-xl font-semibold text-gray-900">Users</h2>
        <p className="mt-1 text-gray-600">
          Create administrator accounts and assign each one to a district.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm"
        >
          <div>
            <h3 className="text-base font-semibold text-gray-900">Create Admin</h3>
            <p className="mt-1 text-sm text-gray-600">
              A secure password is generated when the account is created.
            </p>
          </div>

          <label className="block space-y-1">
            <span className="text-sm font-medium text-gray-700">Full name</span>
            <input
              required
              type="text"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#7a5a3b] focus:outline-none"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-sm font-medium text-gray-700">Email address</span>
            <input
              required
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-[#7a5a3b] focus:outline-none"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-sm font-medium text-gray-700">District</span>
            <select
              required
              value={locationId}
              onChange={(event) => setLocationId(event.target.value)}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-[#7a5a3b] focus:outline-none"
            >
              <option value="">Select district</option>
              {districtOptions.map((district) => (
                <option key={district.value} value={district.value}>
                  {district.label}
                </option>
              ))}
            </select>
          </label>

          {error && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={creating || districtOptions.length === 0}
            className="w-full rounded-lg bg-[#7a5a3b] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#62482f] disabled:cursor-not-allowed disabled:bg-gray-400"
          >
            {creating ? "Creating admin..." : "Create admin"}
          </button>
        </form>

        <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <h3 className="text-base font-semibold text-gray-900">Generated Password</h3>
          {generatedPassword ? (
            <div className="mt-4 space-y-4">
              <p className="text-sm text-gray-600">
                Share this password securely. It is shown only for this browser session.
              </p>
              <code className="block break-all rounded-lg bg-[#f4efe5] px-3 py-3 text-sm font-semibold text-[#62482f]">
                {generatedPassword}
              </code>
              <button
                type="button"
                onClick={handleCopyPassword}
                className="w-full rounded-lg border border-[#cdbd9a] px-4 py-2.5 text-sm font-semibold text-[#7a5a3b] hover:bg-[#f4efe5]"
              >
                {copied ? "Copied" : "Copy password"}
              </button>
            </div>
          ) : (
            <p className="mt-4 text-sm text-gray-500">
              Create an admin to generate their password.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
