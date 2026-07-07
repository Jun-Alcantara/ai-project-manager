"use client";

import { useState } from "react";
import { Button, Description, FieldError, Input, Label, TextArea, TextField } from "@heroui/react";
import { EyeIcon, EyeSlashIcon } from "@heroicons/react/24/outline";
import { Block } from "./helpers";

export function InputsSection() {
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  return (
    <div className="flex flex-col gap-6">
      <Block title="Text field">
        <div className="max-w-sm">
          <TextField>
            <Label>Project name</Label>
            <Input placeholder="Acme dashboard" className="border border-border" />
            <Description className="ps-1">Give your project a memorable name.</Description>
          </TextField>
        </div>
      </Block>
      <Block title="Textarea">
        <div className="max-w-sm">
          <TextField>
            <Label>Description</Label>
            <TextArea placeholder="What is this project about?" rows={4} className="border border-border" />
            <Description className="ps-1">Markdown is supported.</Description>
          </TextField>
        </div>
      </Block>
      <Block title="Layouts">
        <div className="flex flex-col gap-6">
          <TextField fullWidth>
            <Label>Full width</Label>
            <Input placeholder="Spans the entire row" className="border border-border" />
            <Description className="ps-1">One column, full width.</Description>
          </TextField>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField fullWidth>
              <Label>First name</Label>
              <Input placeholder="Jane" className="border border-border" />
            </TextField>
            <TextField fullWidth>
              <Label>Last name</Label>
              <Input placeholder="Doe" className="border border-border" />
            </TextField>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField fullWidth>
              <Label>City</Label>
              <Input placeholder="Berlin" className="border border-border" />
            </TextField>
            <TextField fullWidth>
              <Label>State</Label>
              <Input placeholder="BE" className="border border-border" />
            </TextField>
            <TextField fullWidth>
              <Label>Zip</Label>
              <Input placeholder="10115" className="border border-border" />
            </TextField>
          </div>
        </div>
      </Block>
      <Block title="Password">
        <div className="max-w-sm">
          <TextField>
            <Label>Password</Label>
            <div className="relative w-full">
              <Input
                type={isPasswordVisible ? "text" : "password"}
                placeholder="Enter your password"
                className="border border-border w-full pr-10"
              />
              <Button
                variant="ghost"
                aria-label={isPasswordVisible ? "Hide password" : "Show password"}
                className="absolute right-0 top-1/2 -translate-y-1/2 min-w-fit px-2"
                onPress={() => setIsPasswordVisible(!isPasswordVisible)}
              >
                {isPasswordVisible ? (
                  <EyeSlashIcon className="h-5 w-5" />
                ) : (
                  <EyeIcon className="h-5 w-5" />
                )}
              </Button>
            </div>
            <Description className="ps-1">
              Click the eye icon to toggle password visibility.
            </Description>
          </TextField>
        </div>
      </Block>
      <Block title="Validation states">
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField isInvalid fullWidth defaultValue="not-an-email">
            <Label>Email</Label>
            <Input placeholder="you@example.com" className="border border-danger" />
            <FieldError className="ps-1">Please enter a valid email address.</FieldError>
          </TextField>
          <TextField fullWidth defaultValue="123456">
            <Label>Password</Label>
            <Input type="password" className="border border-warning" />
            <Description className="ps-1 text-warning">Weak password — add more characters.</Description>
          </TextField>
          <TextField fullWidth defaultValue="jane_doe">
            <Label>Username</Label>
            <Input className="border border-success" />
            <Description className="ps-1 text-success">Username is available.</Description>
          </TextField>
        </div>
      </Block>
    </div>
  );
}
