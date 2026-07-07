"use client";

import { Button, Dropdown, Label, Separator, Spinner } from "@heroui/react";
import { useState } from "react";
import { Block, Row } from "./helpers";

function PlusIcon() {
  return (
    <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
    </svg>
  );
}

function EllipsisIcon() {
  return (
    <svg aria-hidden="true" className="size-4" fill="currentColor" viewBox="0 0 24 24">
      <circle cx="5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="19" cy="12" r="2" />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function ButtonsSection() {
  const [isLoading, setIsLoading] = useState(false);

  const handleLoad = () => {
    setIsLoading(true);
    setTimeout(() => setIsLoading(false), 2000);
  };

  return (
    <div className="flex flex-col gap-6">
      <Block title="Variants">
        <Row>
          <Button variant="primary">Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="tertiary">Tertiary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button variant="danger-soft">Danger soft</Button>
        </Row>
      </Block>
      <Block title="Sizes & states">
        <Row>
          <Button variant="primary" size="sm">Small</Button>
          <Button variant="primary" size="md">Medium</Button>
          <Button variant="primary" size="lg">Large</Button>
          <Button variant="primary" isDisabled>Disabled</Button>
        </Row>
      </Block>
      <Block title="With icons">
        <Row>
          <Button variant="primary">
            <PlusIcon />
            Add item
          </Button>
          <Button variant="danger">
            <TrashIcon />
            Delete
          </Button>
          <Dropdown>
            <Button isIconOnly variant="secondary" aria-label="More options">
              <EllipsisIcon />
            </Button>
            <Dropdown.Popover className="min-w-[180px]">
              <Dropdown.Menu onAction={(key) => console.log(`Selected: ${key}`)}>
                <Dropdown.Item id="rename" textValue="Rename">
                  <Label>Rename</Label>
                </Dropdown.Item>
                <Dropdown.Item id="duplicate" textValue="Duplicate">
                  <Label>Duplicate</Label>
                </Dropdown.Item>
                <Separator />
                <Dropdown.Item id="remove" textValue="Remove" variant="danger">
                  <TrashIcon />
                  <Label>Remove</Label>
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        </Row>
      </Block>
      <Block title="Loading state">
        <Row>
          <Button variant="primary" isPending={isLoading} onPress={handleLoad}>
            {({ isPending }) => (
              <>
                {isPending ? <Spinner color="current" size="sm" /> : <PlusIcon />}
                {isPending ? "Saving..." : "Save changes"}
              </>
            )}
          </Button>
          <Button variant="secondary" isPending>
            {({ isPending }) => (
              <>
                {isPending ? <Spinner color="current" size="sm" /> : null}
                Uploading...
              </>
            )}
          </Button>
        </Row>
      </Block>
      <Block title="Dropdown button">
        <Row>
          <Dropdown>
            <Button variant="secondary" aria-label="Actions menu">
              Actions
              <ChevronDownIcon />
            </Button>
            <Dropdown.Popover className="min-w-[200px]">
              <Dropdown.Menu onAction={(key) => console.log(`Selected: ${key}`)}>
                <Dropdown.Item id="new" textValue="New file">
                  <PlusIcon />
                  <Label>New file</Label>
                </Dropdown.Item>
                <Dropdown.Item id="edit" textValue="Edit">
                  <Label>Edit</Label>
                </Dropdown.Item>
                <Separator />
                <Dropdown.Item id="delete" textValue="Delete" variant="danger">
                  <TrashIcon />
                  <Label>Delete</Label>
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        </Row>
      </Block>
    </div>
  );
}
