"use client";

import { Alert, Button, ProgressBar, Slider, Spinner, Tooltip } from "@heroui/react";
import { Block, Row } from "./helpers";

export function FeedbackSection() {
  return (
    <div className="flex flex-col gap-6">
      <Block title="Alerts">
        <div className="flex flex-col gap-3">
          <Alert status="accent" style={{ backgroundColor: 'var(--accent-soft)' }}>
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>Heads up</Alert.Title>
              <Alert.Description>A new version is available.</Alert.Description>
            </Alert.Content>
          </Alert>
          <Alert status="success" style={{ backgroundColor: 'var(--success-soft)' }}>
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>Saved</Alert.Title>
              <Alert.Description>Your changes have been stored.</Alert.Description>
            </Alert.Content>
          </Alert>
          <Alert status="warning" style={{ backgroundColor: 'var(--warning-soft)' }}>
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>Warning</Alert.Title>
              <Alert.Description>Storage is almost full.</Alert.Description>
            </Alert.Content>
          </Alert>
          <Alert status="danger" style={{ backgroundColor: 'var(--danger-soft)' }}>
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>Error</Alert.Title>
              <Alert.Description>Something went wrong.</Alert.Description>
            </Alert.Content>
          </Alert>
        </div>
      </Block>
      <Block title="Progress & loading">
        <div className="flex flex-col gap-4">
          <ProgressBar value={65} aria-label="Upload progress">
            <ProgressBar.Output />
            <ProgressBar.Track>
              <ProgressBar.Fill />
            </ProgressBar.Track>
          </ProgressBar>
          <Row>
            <Spinner size="sm" />
            <Spinner size="md" />
            <Spinner size="lg" />
          </Row>
        </div>
      </Block>
      <Block title="Tooltip">
        <Tooltip>
          <Tooltip.Trigger>
            <Button variant="outline">Hover me</Button>
          </Tooltip.Trigger>
          <Tooltip.Content>Helpful hint</Tooltip.Content>
        </Tooltip>
      </Block>
      <Block title="Slider">
        <div className="max-w-sm">
          <Slider defaultValue={40} aria-label="Volume">
            <Slider.Track>
              <Slider.Fill />
              <Slider.Thumb />
            </Slider.Track>
          </Slider>
        </div>
      </Block>
    </div>
  );
}
